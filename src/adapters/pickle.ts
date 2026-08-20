/**
 * A pickle reader that cannot execute anything.
 *
 * Python's own unpickler is an interpreter with an import-and-call instruction set;
 * whitelisting classes via `find_class` is a filter bolted onto that machinery, and one
 * gap in the filter is remote code execution. This reader has no such machinery: it
 * walks the opcode stream and builds plain data. Every opcode that would import or call
 * something (GLOBAL, REDUCE, NEWOBJ, BUILD, ...) instead records what *would* have been
 * called, as an inert PyGlobal or PyObject.
 */

export class PickleError extends Error {}

/** A module-level name (GLOBAL / STACK_GLOBAL). Pure data — never resolved, never called. */
export class PyGlobal {
  constructor(readonly module: string, readonly name: string) {}

  get path(): string {
    return `${this.module}.${this.name}`;
  }
}

/**
 * Inert stand-in for anything a real unpickler would construct by calling code.
 * `cls` is the dotted path of the callable, `args` what it would have been called
 * with, `state` whatever a later BUILD assigned — for ordinary classes pickled at
 * protocol 2+ that is the instance `__dict__` as a Map.
 */
export class PyObject {
  state: unknown = undefined;

  constructor(readonly cls: string, readonly args: unknown[] = [], readonly kwargs?: Map<unknown, unknown>) {}
}

/**
 * Python dicts come back as Map (keys are often ints), sets as Set, lists and tuples
 * as arrays, bytes as Uint8Array, ints outside the safe range as bigint.
 */
export function readPickle(bytes: Uint8Array): unknown {
  return new Reader(bytes).run();
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

class Reader {
  private pos = 0;
  private readonly view: DataView;
  private readonly stack: unknown[] = [];
  private readonly marks: number[] = [];
  private readonly memo: unknown[] = [];

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  run(): unknown {
    if (!this.bytes.length) throw new PickleError("empty input is not a pickle");
    if (this.bytes[0] !== 0x80) {
      throw new PickleError(
        "no PROTO header, so this is a protocol 0 or 1 text pickle; only protocols 2-5 are supported (Python has written protocol 2 or higher since 3.0)",
      );
    }

    for (;;) {
      const at = this.pos;
      const op = this.u8();
      switch (op) {
        case 0x80: { // PROTO
          const version = this.u8();
          if (version < 2 || version > 5) throw new PickleError(`pickle protocol ${version} is not supported; expected 2-5`);
          break;
        }
        case 0x95: this.u64(); break; // FRAME — length hint only, the stream is contiguous anyway
        case 0x2e: return this.pop(); // STOP

        case 0x28: this.marks.push(this.stack.length); break; // MARK
        case 0x30: this.pop(); break; // POP
        case 0x31: this.popMark(); break; // POP_MARK
        case 0x32: this.stack.push(this.top(at)); break; // DUP

        case 0x4e: this.stack.push(null); break; // NONE
        case 0x88: this.stack.push(true); break; // NEWTRUE
        case 0x89: this.stack.push(false); break; // NEWFALSE

        case 0x4a: this.stack.push(this.view.getInt32(this.need(4), true)); break; // BININT
        case 0x4b: this.stack.push(this.u8()); break; // BININT1
        case 0x4d: this.stack.push(this.view.getUint16(this.need(2), true)); break; // BININT2
        case 0x8a: this.stack.push(this.long(this.u8())); break; // LONG1
        case 0x8b: this.stack.push(this.long(this.u32())); break; // LONG4
        case 0x47: this.stack.push(this.view.getFloat64(this.need(8), false)); break; // BINFLOAT, big-endian

        case 0x8c: this.stack.push(this.str(this.u8())); break; // SHORT_BINUNICODE
        case 0x58: this.stack.push(this.str(this.u32())); break; // BINUNICODE
        case 0x8d: this.stack.push(this.str(this.u64())); break; // BINUNICODE8

        case 0x43: this.stack.push(this.read(this.u8()).slice()); break; // SHORT_BINBYTES
        case 0x42: this.stack.push(this.read(this.u32()).slice()); break; // BINBYTES
        case 0x8e: this.stack.push(this.read(this.u64()).slice()); break; // BINBYTES8
        case 0x96: this.stack.push(this.read(this.u64()).slice()); break; // BYTEARRAY8
        case 0x97: // NEXT_BUFFER
        case 0x98: // READONLY_BUFFER
          throw new PickleError(
            `out-of-band buffer opcode at offset ${at}: this pickle needs buffers passed alongside it, which a file on disk cannot carry`,
          );

        case 0x29: this.stack.push([]); break; // EMPTY_TUPLE
        case 0x5d: this.stack.push([]); break; // EMPTY_LIST
        case 0x7d: this.stack.push(new Map()); break; // EMPTY_DICT
        case 0x8f: this.stack.push(new Set()); break; // EMPTY_SET

        case 0x74: this.stack.push(this.popMark()); break; // TUPLE
        case 0x85: this.stack.push([this.pop()]); break; // TUPLE1
        case 0x86: { const b = this.pop(); this.stack.push([this.pop(), b]); break; } // TUPLE2
        case 0x87: { const c = this.pop(); const b = this.pop(); this.stack.push([this.pop(), b, c]); break; } // TUPLE3
        case 0x6c: this.stack.push(this.popMark()); break; // LIST
        case 0x64: this.stack.push(this.pairsToMap(this.popMark(), at)); break; // DICT
        case 0x91: this.stack.push(new Set(this.popMark())); break; // FROZENSET

        case 0x61: { const item = this.pop(); this.asList(at).push(item); break; } // APPEND
        case 0x65: { const items = this.popMark(); this.asList(at).push(...items); break; } // APPENDS
        case 0x73: { const v = this.pop(); const k = this.pop(); this.asMap(at).set(k, v); break; } // SETITEM
        case 0x75: { // SETITEMS
          const items = this.popMark();
          const map = this.asMap(at);
          if (items.length % 2) throw new PickleError(`SETITEMS with an odd number of stack items at offset ${at}`);
          for (let i = 0; i < items.length; i += 2) map.set(items[i], items[i + 1]);
          break;
        }
        case 0x90: { // ADDITEMS
          const items = this.popMark();
          const set = this.top(at);
          if (!(set instanceof Set)) throw new PickleError(`ADDITEMS onto a non-set at offset ${at}`);
          for (const item of items) set.add(item);
          break;
        }

        case 0x94: this.memo.push(this.top(at)); break; // MEMOIZE
        case 0x71: this.memo[this.u8()] = this.top(at); break; // BINPUT
        case 0x72: this.memo[this.u32()] = this.top(at); break; // LONG_BINPUT
        case 0x68: this.stack.push(this.get(this.u8(), at)); break; // BINGET
        case 0x6a: this.stack.push(this.get(this.u32(), at)); break; // LONG_BINGET

        case 0x63: { const module = this.line(); this.stack.push(new PyGlobal(module, this.line())); break; } // GLOBAL
        case 0x93: { // STACK_GLOBAL
          const name = this.pop();
          const module = this.pop();
          if (typeof module !== "string" || typeof name !== "string") {
            throw new PickleError(`STACK_GLOBAL with non-string operands at offset ${at}`);
          }
          this.stack.push(new PyGlobal(module, name));
          break;
        }

        case 0x52: { const args = this.asArgs(this.pop(), "REDUCE", at); this.stack.push(new PyObject(this.callee(at).path, args)); break; } // REDUCE
        case 0x81: { const args = this.asArgs(this.pop(), "NEWOBJ", at); this.stack.push(new PyObject(this.callee(at).path, args)); break; } // NEWOBJ
        case 0x92: { // NEWOBJ_EX
          const kwargs = this.pop();
          const args = this.asArgs(this.pop(), "NEWOBJ_EX", at);
          if (!(kwargs instanceof Map)) throw new PickleError(`NEWOBJ_EX with non-dict kwargs at offset ${at}`);
          this.stack.push(new PyObject(this.callee(at).path, args, kwargs));
          break;
        }
        case 0x69: { const module = this.line(); const name = this.line(); this.stack.push(new PyObject(`${module}.${name}`, this.popMark())); break; } // INST
        case 0x6f: { // OBJ
          const items = this.popMark();
          const cls = items.shift();
          if (!(cls instanceof PyGlobal)) throw new PickleError(`OBJ without a class under the mark at offset ${at}`);
          this.stack.push(new PyObject(cls.path, items));
          break;
        }
        case 0x62: { // BUILD
          const state = this.pop();
          const target = this.top(at);
          if (!(target instanceof PyObject)) throw new PickleError(`BUILD on something that is not a class instance at offset ${at}`);
          target.state = state;
          break;
        }

        default:
          throw new PickleError(`unsupported opcode 0x${op.toString(16).padStart(2, "0")} at offset ${at}`);
      }
    }
  }

  /** Reserve `n` bytes and return the offset they start at. */
  private need(n: number): number {
    const start = this.pos;
    if (start + n > this.bytes.length) {
      throw new PickleError(`truncated pickle: needed ${n} byte(s) at offset ${start}, only ${this.bytes.length - start} left`);
    }
    this.pos += n;
    return start;
  }

  private read(n: number): Uint8Array {
    const start = this.need(n);
    return this.bytes.subarray(start, start + n);
  }

  private u8(): number { return this.view.getUint8(this.need(1)); }
  private u32(): number { return this.view.getUint32(this.need(4), true); }

  private u64(): number {
    const value = this.view.getBigUint64(this.need(8), true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new PickleError(`8-byte length ${value} at offset ${this.pos - 8} is implausibly large`);
    return Number(value);
  }

  /** LONG1/LONG4 payload: little-endian two's complement of arbitrary width. */
  private long(n: number): number | bigint {
    const raw = this.read(n);
    if (!n) return 0;
    let value = 0n;
    for (let i = n - 1; i >= 0; i--) value = (value << 8n) | BigInt(raw[i]!);
    if (raw[n - 1]! & 0x80) value -= 1n << BigInt(8 * n);
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value;
  }

  private str(n: number): string {
    const at = this.pos;
    try {
      return utf8.decode(this.read(n));
    } catch (cause) {
      if (cause instanceof PickleError) throw cause;
      throw new PickleError(`invalid UTF-8 in string at offset ${at}`);
    }
  }

  /** Newline-terminated ASCII field of GLOBAL/INST. */
  private line(): string {
    const start = this.pos;
    const end = this.bytes.indexOf(0x0a, start);
    if (end < 0) throw new PickleError(`unterminated text argument at offset ${start}`);
    this.pos = end + 1;
    return utf8.decode(this.bytes.subarray(start, end));
  }

  private pop(): unknown {
    if (!this.stack.length) throw new PickleError(`stack underflow at offset ${this.pos}`);
    return this.stack.pop();
  }

  private top(at: number): unknown {
    if (!this.stack.length) throw new PickleError(`stack underflow at offset ${at}`);
    return this.stack[this.stack.length - 1];
  }

  private popMark(): unknown[] {
    const mark = this.marks.pop();
    if (mark === undefined) throw new PickleError(`no MARK on the stack at offset ${this.pos}`);
    return this.stack.splice(mark);
  }

  private get(index: number, at: number): unknown {
    if (!(index in this.memo)) throw new PickleError(`memo slot ${index} was never filled (offset ${at})`);
    return this.memo[index];
  }

  private asList(at: number): unknown[] {
    const target = this.top(at);
    if (!Array.isArray(target)) throw new PickleError(`APPEND onto a non-list at offset ${at}`);
    return target;
  }

  private asMap(at: number): Map<unknown, unknown> {
    const target = this.top(at);
    if (!(target instanceof Map)) throw new PickleError(`SETITEM onto a non-dict at offset ${at}`);
    return target;
  }

  private pairsToMap(items: unknown[], at: number): Map<unknown, unknown> {
    if (items.length % 2) throw new PickleError(`DICT with an odd number of stack items at offset ${at}`);
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < items.length; i += 2) map.set(items[i], items[i + 1]);
    return map;
  }

  private asArgs(value: unknown, op: string, at: number): unknown[] {
    if (!Array.isArray(value)) throw new PickleError(`${op} with non-tuple arguments at offset ${at}`);
    return value;
  }

  /** The would-be callable. Anything but a plain global name is refused rather than guessed at. */
  private callee(at: number): PyGlobal {
    const value = this.pop();
    if (!(value instanceof PyGlobal)) throw new PickleError(`callable at offset ${at} is not a module-level name`);
    return value;
  }
}

import { describe, expect, it } from "vitest";

import { PickleError, PyGlobal, PyObject, readPickle } from "../src/adapters/pickle.js";

/** A protocol-2 pickle: header, the given opcodes (strings expand to their bytes), STOP. */
const pkl = (...parts: (number | string)[]) => {
  const bytes = [0x80, 2];
  for (const part of parts) {
    if (typeof part === "number") bytes.push(part);
    else for (const char of part) bytes.push(char.charCodeAt(0));
  }
  bytes.push(0x2e);
  return Uint8Array.from(bytes);
};

describe("readPickle scalars", () => {
  it("reads the fixed-width integers", () => {
    expect(readPickle(pkl("K", 42))).toBe(42); // BININT1
    expect(readPickle(pkl("M", 0x39, 0x05))).toBe(1337); // BININT2
    expect(readPickle(pkl("J", 0xfe, 0xff, 0xff, 0xff))).toBe(-2); // BININT
  });

  it("reads LONG1 as two's complement, falling back to bigint past the safe range", () => {
    expect(readPickle(pkl(0x8a, 0))).toBe(0);
    expect(readPickle(pkl(0x8a, 1, 0xff))).toBe(-1);
    expect(readPickle(pkl(0x8a, 9, 0, 0, 0, 0, 0, 0, 0, 0, 1))).toBe(18446744073709551616n);
  });

  it("reads BINFLOAT big-endian", () => {
    expect(readPickle(pkl("G", 0x3f, 0xf8, 0, 0, 0, 0, 0, 0))).toBe(1.5);
  });

  it("reads None and the booleans", () => {
    expect(readPickle(pkl("(", "N", 0x88, 0x89, "t"))).toEqual([null, true, false]);
  });

  it("reads unicode strings of every width", () => {
    expect(readPickle(pkl(0x8c, 2, "hi"))).toBe("hi"); // SHORT_BINUNICODE
    expect(readPickle(pkl("X", 2, 0, 0, 0, "hi"))).toBe("hi"); // BINUNICODE
    expect(readPickle(pkl(0x8d, 2, 0, 0, 0, 0, 0, 0, 0, "hi"))).toBe("hi"); // BINUNICODE8
  });

  it("reads bytes and bytearray as Uint8Array", () => {
    expect(readPickle(pkl("C", 2, 1, 2))).toEqual(Uint8Array.from([1, 2])); // SHORT_BINBYTES
    expect(readPickle(pkl(0x96, 1, 0, 0, 0, 0, 0, 0, 0, 7))).toEqual(Uint8Array.from([7])); // BYTEARRAY8
  });
});

describe("readPickle containers", () => {
  it("builds tuples of every arity", () => {
    expect(readPickle(pkl(")"))).toEqual([]);
    expect(readPickle(pkl("K", 1, 0x85))).toEqual([1]);
    expect(readPickle(pkl("K", 1, "K", 2, 0x86))).toEqual([1, 2]);
    expect(readPickle(pkl("K", 1, "K", 2, "K", 3, 0x87))).toEqual([1, 2, 3]);
    expect(readPickle(pkl("(", "K", 1, "K", 2, "K", 3, "K", 4, "t"))).toEqual([1, 2, 3, 4]);
  });

  it("builds lists via LIST, APPEND and APPENDS", () => {
    expect(readPickle(pkl("(", "K", 1, "l"))).toEqual([1]);
    expect(readPickle(pkl("]", "K", 1, "a"))).toEqual([1]);
    expect(readPickle(pkl("]", "(", "K", 1, "K", 2, "e"))).toEqual([1, 2]);
  });

  it("builds dicts via DICT, SETITEM and SETITEMS, keeping int keys", () => {
    expect(readPickle(pkl("(", "K", 0, 0x8c, 1, "a", "d"))).toEqual(new Map([[0, "a"]]));
    expect(readPickle(pkl("}", "K", 0, 0x8c, 1, "a", "s"))).toEqual(new Map([[0, "a"]]));
    expect(readPickle(pkl("}", "(", "K", 0, "K", 1, "K", 2, "K", 3, "u"))).toEqual(new Map([[0, 1], [2, 3]]));
  });

  it("builds sets via ADDITEMS and FROZENSET", () => {
    expect(readPickle(pkl(0x8f, "(", "K", 1, "K", 2, 0x90))).toEqual(new Set([1, 2]));
    expect(readPickle(pkl("(", "K", 1, 0x91))).toEqual(new Set([1]));
  });

  it("resolves memo references to the same object", () => {
    const viaBinput = readPickle(pkl("]", "q", 0, "K", 1, "a", "h", 0, 0x86)) as unknown[];
    expect(viaBinput[0]).toEqual([1]);
    expect(viaBinput[1]).toBe(viaBinput[0]); // same object, not a copy
    const viaMemoize = readPickle(pkl(0x8c, 1, "x", 0x94, "h", 0, 0x86));
    expect(viaMemoize).toEqual(["x", "x"]);
  });
});

describe("readPickle placeholders", () => {
  it("turns GLOBAL + REDUCE into an inert PyObject", () => {
    const result = readPickle(pkl("c", "posix\nsystem\n", 0x8c, 4, "echo", 0x85, "R"));
    expect(result).toBeInstanceOf(PyObject);
    expect(result).toMatchObject({ cls: "posix.system", args: ["echo"] });
  });

  it("turns STACK_GLOBAL + NEWOBJ + BUILD into a PyObject carrying its state", () => {
    const result = readPickle(pkl(0x8c, 1, "m", 0x8c, 1, "C", 0x93, ")", 0x81, "}", 0x8c, 1, "k", "K", 5, "s", "b"));
    expect(result).toBeInstanceOf(PyObject);
    expect(result).toMatchObject({ cls: "m.C", args: [], state: new Map([["k", 5]]) });
  });

  it("leaves a bare global as a PyGlobal, never resolving it", () => {
    const result = readPickle(pkl("c", "os\nsystem\n"));
    expect(result).toBeInstanceOf(PyGlobal);
    expect((result as PyGlobal).path).toBe("os.system");
  });

  it("records NEWOBJ_EX kwargs", () => {
    const result = readPickle(pkl(0x8c, 1, "m", 0x8c, 1, "C", 0x93, ")", "}", 0x92));
    expect(result).toMatchObject({ cls: "m.C", args: [], kwargs: new Map() });
  });
});

describe("readPickle errors", () => {
  it("rejects empty input", () => {
    expect(() => readPickle(new Uint8Array())).toThrow(/empty/);
  });

  it("rejects protocol 0/1 text pickles by name", () => {
    const proto0 = Uint8Array.from([..."(dp0\nS'a'\np1\nI1\ns."].map((c) => c.charCodeAt(0)));
    expect(() => readPickle(proto0)).toThrow(/protocol 0 or 1/);
  });

  it("rejects protocol versions above 5", () => {
    expect(() => readPickle(Uint8Array.from([0x80, 6, 0x2e]))).toThrow(/protocol 6/);
  });

  it("names unknown opcodes and their offset", () => {
    expect(() => readPickle(pkl(0x20))).toThrow(/0x20 at offset 2/);
  });

  it("reports truncation instead of misreading", () => {
    expect(() => readPickle(Uint8Array.from([0x80, 4, 0x8c, 10, 0x68, 0x69]))).toThrow(/truncated/);
    expect(() => readPickle(Uint8Array.from([0x80, 4, 0x4b]))).toThrow(PickleError);
  });

  it("rejects out-of-band buffer opcodes with an explanation", () => {
    expect(() => readPickle(pkl(0x97))).toThrow(/out-of-band/);
  });

  it("rejects reads from an unfilled memo slot", () => {
    expect(() => readPickle(pkl("h", 5))).toThrow(/memo slot 5/);
  });
});

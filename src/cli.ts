#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";

import { FORMAT_VERSION, deriveRoots, formatIssues, nodeLabel, redact, stats, validate, type RaptorFile, type Tree } from "./core/index.js";
import { ParseError, parseFieldFlags, parseJsonl, type Fields } from "./adapters/jsonl.js";
import { FormatError, readOfficialTree } from "./adapters/official.js";
import { PickleError } from "./adapters/pickle.js";

const usage = `raptor-tree <command>

  validate <file.raptor-tree.json>
      Check a file and print per-tree statistics.
      --strict   treat warnings as failure

  import <out.raptor-tree.json> <input>...
      Convert node dumps into the format, one tree per input file. The reader is
      chosen by extension: .pkl/.pickle for the official implementation, JSONL
      otherwise.
      --field=name=source   remap a JSONL field (id, level, text, children, title)
      Name a tree explicitly with name=path, otherwise the filename is used.

  redact <in.raptor-tree.json> <out.raptor-tree.json>
      Replace every text, metadata value and id with synthetic stand-ins, keeping the
      structure identical. For sharing a tree — screenshots, bug reports — when the
      contents are confidential.
      --keep-ids   leave node ids and tree names alone (they often name documents)

Exit codes: 0 ok, 1 check failed, 2 bad usage.`;

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const flags = rest.filter((a) => a.startsWith("--"));
  const args = rest.filter((a) => !a.startsWith("--"));

  switch (command) {
    case "validate":
      return runValidate(args, flags.includes("--strict"));
    case "import":
      return runImport(args, flags);
    case "redact":
      return runRedact(args, flags);
    case undefined:
    case "--help":
    case "-h":
      console.log(usage);
      return command ? 0 : 2;
    default:
      console.error(`Unknown command "${command}".\n\n${usage}`);
      return 2;
  }
}

function runValidate(args: string[], strict: boolean): number {
  if (args.length !== 1) {
    console.error(`validate takes exactly one file.\n\n${usage}`);
    return 2;
  }
  const path = args[0]!;

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    console.error(`Cannot read ${path}: ${(cause as Error).message}`);
    return 2;
  }

  const result = validate(data);
  if (result.file) {
    console.log(`${path}  (source: ${result.file.source})`);
    for (const tree of result.file.trees) console.log(`\n${describe(tree)}`);
    console.log("");
  }

  if (!result.issues.length) {
    console.log("No issues.");
    return 0;
  }
  console.log(formatIssues(result.issues, 40)); // the panel shows all of them

  const errors = result.issues.filter((i) => i.severity === "error").length;
  if (errors) return 1;
  if (strict) {
    console.log("\n--strict: warnings count as failure.");
    return 1;
  }
  return 0;
}

function describe(tree: Tree): string {
  const s = stats(tree);
  const byId = new Map(tree.nodes.map((n) => [n.id, n]));
  const lines = [
    `${tree.name}: ${s.nodes} nodes, ${s.roots} root(s), ${s.leaves} leaves, depth ${s.depth}`,
    ...s.byLevel.map(([level, count]) => `  level ${level}: ${count}${level === 0 ? " (leaves)" : ""}`),
  ];
  if (s.orphans) lines.push(`  orphans: ${s.orphans}`);
  if (s.unreachable) lines.push(`  unreachable from roots: ${s.unreachable}`);
  // Naming the roots says what the tree is about, which bare counts never do.
  for (const root of tree.roots.slice(0, 8)) {
    const node = byId.get(root);
    if (node) lines.push(`  root: ${truncate(nodeLabel(node), 72)}`);
  }
  if (tree.roots.length > 8) lines.push(`  ... and ${tree.roots.length - 8} more roots`);
  return lines.join("\n");
}

const truncate = (text: string, width: number) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);

function runImport(args: string[], flags: string[]): number {
  const [out, ...inputs] = args;
  if (!out || !inputs.length) {
    console.error(`import needs an output file and at least one input.\n\n${usage}`);
    return 2;
  }

  let fields;
  try {
    fields = parseFieldFlags(flags.filter((f) => f.startsWith("--field=")).map((f) => f.slice(8)));
  } catch (cause) {
    console.error((cause as Error).message);
    return 2;
  }

  const trees: Tree[] = [];
  const seen = new Set<string>();
  let pickles = 0;
  for (const input of inputs) {
    const split = input.indexOf("=");
    const name = split > 0 ? input.slice(0, split) : basename(input).replace(/\.[^.]+$/, "");
    const path = split > 0 ? input.slice(split + 1) : input;

    if (seen.has(name)) {
      console.error(`Two trees would be named "${name}". Give them explicit names: name=${path}`);
      return 2;
    }
    seen.add(name);

    try {
      trees.push(readTree(path, name, fields));
      if (isPickle(path)) pickles++;
    } catch (cause) {
      const known = cause instanceof ParseError || cause instanceof PickleError || cause instanceof FormatError;
      console.error(known ? `${path}: ${(cause as Error).message}` : `Cannot read ${path}: ${(cause as Error).message}`);
      return known ? 1 : 2;
    }
  }

  const file: RaptorFile = {
    raptorTreeVersion: FORMAT_VERSION,
    source: pickles === trees.length ? "official" : pickles ? "mixed" : "jsonl",
    created: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    trees,
  };
  writeFileSync(out, JSON.stringify(file));

  for (const tree of trees) console.log(describe(tree));
  if (pickles) {
    // Worth stating plainly: a pickle is normally executable, and people know it.
    console.log(`\nRead ${pickles === 1 ? "1 pickle" : `${pickles} pickles`} as data only — nothing in them was executed.`);
  }
  console.log(`\nWrote ${out}`);
  return 0;
}

function runRedact(args: string[], flags: string[]): number {
  const [input, out] = args;
  if (!input || !out || args.length !== 2) {
    console.error(`redact takes an input and an output file.\n\n${usage}`);
    return 2;
  }

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(input, "utf8"));
  } catch (cause) {
    console.error(`Cannot read ${input}: ${(cause as Error).message}`);
    return 2;
  }

  const result = validate(data);
  if (!result.file) {
    console.error(`${input} is not a valid tree, so redacting it would hide real errors:`);
    console.error(formatIssues(result.issues, 40));
    return 1;
  }

  const keepIds = flags.includes("--keep-ids");
  writeFileSync(out, JSON.stringify(redact(result.file, { keepIds })));
  const nodes = result.file.trees.reduce((sum, tree) => sum + tree.nodes.length, 0);
  console.log(`Redacted ${nodes} nodes across ${result.file.trees.length} tree(s) into ${out}.`);
  console.log(
    keepIds
      ? "Levels, child lists and ids are unchanged; every text and metadata value is synthetic."
      : "Levels and the shape of the tree are unchanged; texts, metadata, ids and tree names are all synthetic.",
  );
  return 0;
}

const isPickle = (path: string) => [".pkl", ".pickle"].includes(extname(path).toLowerCase());

/** Reader chosen by extension: one less thing to remember than a per-format subcommand. */
function readTree(path: string, name: string, fields: Fields): Tree {
  if (isPickle(path)) return readOfficialTree(readFileSync(path), name);
  const nodes = parseJsonl(readFileSync(path, "utf8"), fields);
  return { name, roots: deriveRoots(nodes), nodes };
}

process.exit(main(process.argv.slice(2)));

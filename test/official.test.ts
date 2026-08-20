import { existsSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { FormatError, readOfficialTree } from "../src/adapters/official.js";
import { PickleError } from "../src/adapters/pickle.js";
import { validate } from "../src/core/index.js";
import type { Tree } from "../src/core/types.js";

const load = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

// The 7-node fixture tree: 4 leaves, 2 summaries, 1 root, layers 0/1/2.
const expected: Tree = {
  name: "fixture",
  roots: ["6"],
  nodes: [
    { id: "0", level: 0, text: "Leaf zero: the quick brown fox jumps over the lazy dog.", children: [] },
    { id: "1", level: 0, text: "Leaf one: sphinx of black quartz, judge my vow.", children: [] },
    { id: "2", level: 0, text: "Leaf two: how vexingly quick daft zebras jump.", children: [] },
    { id: "3", level: 0, text: "Leaf three: pack my box with five dozen liquor jugs.", children: [] },
    { id: "4", level: 1, text: "Summary of leaves 0 and 1, covering foxes and sphinxes.", children: ["0", "1"] },
    { id: "5", level: 1, text: "Summary of leaves 2 and 3, covering zebras and jugs.", children: ["2", "3"] },
    { id: "6", level: 2, text: "Root summary spanning every leaf in the collection.", children: ["4", "5"] },
  ],
};

describe("readOfficialTree", () => {
  it("reads the same tree from protocols 2, 4 and 5", () => {
    for (const fixture of ["tree-proto2.pkl", "tree-proto4.pkl", "tree-proto5.pkl"]) {
      expect(readOfficialTree(load(fixture), "fixture"), fixture).toEqual(expected);
    }
  });

  it("survives numpy embeddings and discards them", () => {
    // `expected` carries no meta and no embeddings, so equality proves the drop.
    expect(readOfficialTree(load("tree-numpy-embeddings.pkl"), "fixture")).toEqual(expected);
  });

  it("produces a tree the validator has nothing to say about", () => {
    const tree = readOfficialTree(load("tree-proto4.pkl"), "fixture");
    const result = validate({ raptorTreeVersion: 1, source: "official", trees: [tree] });
    expect(result.issues).toEqual([]);
  });

  it("rejects the malicious pickle without executing its payload", () => {
    // The fixture reduces to os.system("echo PWNED > /tmp/raptor-pwned").
    rmSync("/tmp/raptor-pwned", { force: true });
    expect(() => readOfficialTree(load("malicious.pkl"), "evil")).toThrow(FormatError);
    expect(() => readOfficialTree(load("malicious.pkl"), "evil")).toThrow(/not a RAPTOR tree.*posix\.system/);
    expect(existsSync("/tmp/raptor-pwned")).toBe(false);
  });

  it("says what a non-tree pickle contained instead", () => {
    expect(() => readOfficialTree(load("not-a-tree.pkl"), "nope")).toThrow(/not a RAPTOR tree.*found a dict/);
  });

  it("reports truncated and empty input clearly", () => {
    expect(() => readOfficialTree(load("tree-proto4.pkl").slice(0, 40), "cut")).toThrow(PickleError);
    expect(() => readOfficialTree(load("tree-proto4.pkl").slice(0, 40), "cut")).toThrow(/truncated|offset/);
    expect(() => readOfficialTree(new Uint8Array(), "empty")).toThrow(/empty/);
  });
});

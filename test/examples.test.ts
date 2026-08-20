import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { stats, validate } from "../src/core/index.js";

const load = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../examples/${name}`, import.meta.url)), "utf8"));

describe("examples", () => {
  it("small.raptor-tree.json is clean", () => {
    const result = validate(load("small.raptor-tree.json"));
    expect(result.issues).toEqual([]);
    expect(stats(result.file!.trees[0]!)).toMatchObject({ nodes: 8, roots: 1, depth: 2, orphans: 0 });
  });

  it("flawed.raptor-tree.json stays valid and reports every flaw once", () => {
    const result = validate(load("flawed.raptor-tree.json"));
    expect(result.valid).toBe(true);
    expect(result.issues.every((i) => i.severity === "warning")).toBe(true);
    expect(result.issues.map((i) => i.code).sort()).toEqual(["empty-text", "multiple-parents", "orphan", "unknown-child"]);
    expect(stats(result.file!.trees[0]!)).toMatchObject({ orphans: 1, unreachable: 1 });
  });
});

describe("examples/strawberry.raptor-tree.json", () => {
  const result = validate(load("strawberry.raptor-tree.json"));

  it("is clean — it is the first thing anyone sees", () => {
    expect(result.issues).toEqual([]);
  });

  it("has four levels with summaries at every one of them", () => {
    const tree = result.file!.trees[0]!;
    expect(stats(tree)).toMatchObject({ nodes: 43, roots: 1, leaves: 27, depth: 3, orphans: 0, unreachable: 0 });
    // Every non-leaf must carry real text, or the example would demonstrate the very
    // flaw this tool exists to find.
    for (const node of tree.nodes) {
      if (!node.children.length) continue;
      expect(node.text.length, node.id).toBeGreaterThan(150);
      expect(node.meta?.["title"], node.id).toBeTruthy();
    }
  });

  it("gives every node a title, so labels are names rather than sentence openings", () => {
    for (const node of result.file!.trees[0]!.nodes) {
      expect(typeof node.meta?.["title"], node.id).toBe("string");
    }
  });
});

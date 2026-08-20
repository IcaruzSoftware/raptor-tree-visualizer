import { describe, expect, it } from "vitest";

import { stats, type Tree, type TreeNode } from "../src/core/index.js";

const node = (id: string, level: number, children: string[] = []): TreeNode => ({ id, level, text: "x", children });

/** r(2) -> a(1) -> a1(0), a2(0);  r -> b(1) -> b1(0) */
const tree: Tree = {
  name: "t",
  roots: ["r"],
  nodes: [node("r", 2, ["a", "b"]), node("a", 1, ["a1", "a2"]), node("b", 1, ["b1"]), node("a1", 0), node("a2", 0), node("b1", 0)],
};

describe("stats", () => {
  it("counts nodes, leaves, roots and depth", () => {
    expect(stats(tree)).toMatchObject({ nodes: 6, leaves: 3, roots: 1, depth: 2, orphans: 0, unreachable: 0 });
  });

  it("lists levels from the top down", () => {
    expect(stats(tree).byLevel).toEqual([[2, 1], [1, 2], [0, 3]]);
  });

  it("counts a parentless node as both orphan and unreachable", () => {
    const result = stats({ ...tree, nodes: [...tree.nodes, node("stray", 0)] });
    expect(result).toMatchObject({ nodes: 7, orphans: 1, unreachable: 1 });
  });

  it("handles a single node", () => {
    expect(stats({ name: "t", roots: ["a"], nodes: [node("a", 0)] })).toMatchObject({ depth: 0, leaves: 1 });
  });

  it("counts a shared child once", () => {
    const shared: Tree = {
      name: "t",
      roots: ["r"],
      nodes: [node("r", 2, ["a", "b"]), node("a", 1, ["s"]), node("b", 1, ["s"]), node("s", 0)],
    };
    expect(stats(shared)).toMatchObject({ nodes: 4, leaves: 1, unreachable: 0 });
  });

  it("ignores edges to nodes that do not exist", () => {
    const gap: Tree = { name: "t", roots: ["r"], nodes: [node("r", 1, ["a", "missing"]), node("a", 0)] };
    expect(stats(gap)).toMatchObject({ nodes: 2, leaves: 1, depth: 1, unreachable: 0 });
  });
});

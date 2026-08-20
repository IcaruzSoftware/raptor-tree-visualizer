import { describe, expect, it } from "vitest";

import { TreeIndex, nodeLabel } from "../src/core/index.js";
import type { TreeNode } from "../src/core/index.js";

const node = (id: string, level: number, children: string[] = []): TreeNode => ({ id, level, text: id, children });

describe("TreeIndex", () => {
  const index = new TreeIndex([
    node("r", 2, ["a", "b"]),
    node("a", 1, ["shared"]),
    node("b", 1, ["shared", "gone", "b"]),
    node("shared", 0),
    node("stray", 0),
  ]);

  it("keeps only edges that resolve", () => {
    expect(index.childrenOf("b")).toEqual(["shared"]);
    expect(index.childrenOf("r")).toEqual(["a", "b"]);
    expect(index.childrenOf("nobody")).toEqual([]);
  });

  it("reports the dropped edges, so they can still be warned about", () => {
    expect(index.dangling).toEqual(["b -> gone", "b -> b"]);
  });

  it("records every parent of a shared child", () => {
    expect(index.parentsOf("shared")).toEqual(["a", "b"]);
    expect(index.parentsOf("r")).toEqual([]);
  });

  it("finds the highest level", () => {
    expect(index.topLevel).toBe(2);
    expect(new TreeIndex([node("x", 0)]).topLevel).toBe(0);
    expect(new TreeIndex([]).topLevel).toBe(0);
  });

  it("identifies leaves by resolved edges, not by level", () => {
    expect(index.isLeaf("shared")).toBe(true);
    expect(index.isLeaf("b")).toBe(false);
  });

  it("walks down from the roots", () => {
    expect([...index.reachableFrom(["r"])].sort()).toEqual(["a", "b", "r", "shared"]);
    expect([...index.reachableFrom(["nobody"])]).toEqual([]);
  });

  it("finds orphans and shared children", () => {
    expect(index.orphans(["r"])).toEqual(["stray"]);
    expect(index.orphans(["r", "stray"])).toEqual([]);
    expect(index.shared()).toEqual(["shared"]);
  });

  it("counts leaves per subtree, counting a shared child under each parent", () => {
    const counts = index.leafCounts();
    expect(counts.get("shared")).toBe(1);
    expect(counts.get("a")).toBe(1);
    expect(counts.get("r")).toBe(2);
  });

  it("reuses the original children array when nothing was dropped", () => {
    const source = node("only", 1, []);
    expect(new TreeIndex([source]).childrenOf("only")).toBe(source.children);
  });
});

describe("nodeLabel", () => {
  it("prefers the title", () => {
    expect(nodeLabel({ id: "a", level: 0, text: "long text", children: [], meta: { title: "Short" } })).toBe("Short");
  });

  it("falls back to the text and collapses whitespace", () => {
    expect(nodeLabel({ id: "a", level: 0, text: " two\n\n  words ", children: [] })).toBe("two words");
  });

  it("ignores a title that is empty or not a string", () => {
    expect(nodeLabel({ id: "a", level: 0, text: "text", children: [], meta: { title: "" } })).toBe("text");
    expect(nodeLabel({ id: "a", level: 0, text: "text", children: [], meta: { title: 42 } })).toBe("text");
  });
});

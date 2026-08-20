import { describe, expect, it } from "vitest";

import type { Tree, TreeNode } from "../src/core/index.js";
import { layout, pathToRoot } from "../src/view/layout.js";

const node = (id: string, level: number, children: string[] = []): TreeNode => ({ id, level, text: id, children });

const tree = (nodes: TreeNode[], roots: string[]): Tree => ({ name: "t", roots, nodes });

/** r(2) -> a(1) -> a1,a2 ;  r -> b(1) -> b1 */
const balanced = tree(
  [node("r", 2, ["a", "b"]), node("a", 1, ["a1", "a2"]), node("b", 1, ["b1"]), node("a1", 0), node("a2", 0), node("b1", 0)],
  ["r"],
);

const radius = (l: ReturnType<typeof layout>, id: string) => l.byId.get(id)!.radius;

describe("layout", () => {
  it("places every node once", () => {
    const l = layout(balanced);
    expect(l.nodes).toHaveLength(6);
    expect(l.byId.size).toBe(6);
  });

  it("puts a single root at the centre and each level one ring further out", () => {
    const l = layout(balanced);
    expect(radius(l, "r")).toBe(0);
    expect(radius(l, "a")).toBe(radius(l, "b"));
    expect(radius(l, "a1")).toBeGreaterThan(radius(l, "a"));
  });

  it("pushes rings out when there are several roots, so they do not overlap", () => {
    const l = layout(tree([node("r1", 1, ["a"]), node("r2", 1, ["b"]), node("a", 0), node("b", 0)], ["r1", "r2"]));
    expect(radius(l, "r1")).toBeGreaterThan(0);
    expect(l.byId.get("r1")!.angle).not.toBe(l.byId.get("r2")!.angle);
  });

  it("sizes arcs by leaf count, so a denser branch gets more room", () => {
    const l = layout(balanced);
    // "a" has two leaves, "b" has one.
    expect(l.byId.get("a")!.arc).toBeCloseTo(l.byId.get("b")!.arc * 2, 5);
    expect(l.byId.get("a")!.leaves).toBe(2);
    expect(l.byId.get("b")!.leaves).toBe(1);
  });

  it("gives the full circle to the top level", () => {
    const l = layout(balanced);
    const leaves = l.nodes.filter((p) => p.node.level === 0);
    expect(leaves.reduce((sum, p) => sum + p.arc, 0)).toBeCloseTo(Math.PI * 2, 5);
  });

  it("keeps an unreachable node visible and marks it", () => {
    const l = layout(tree([...balanced.nodes, node("stray", 0)], ["r"]));
    const stray = l.byId.get("stray");
    expect(stray).toBeDefined();
    expect(stray!.detached).toBe(true);
    expect(l.byId.get("r")!.detached).toBe(false);
  });

  it("places a shared child once and marks both edges irregular", () => {
    const l = layout(tree([node("r", 2, ["a", "b"]), node("a", 1, ["s"]), node("b", 1, ["s"]), node("s", 0)], ["r"]));
    expect(l.byId.size).toBe(4);
    const toShared = l.edges.filter((e) => e.to.node.id === "s");
    expect(toShared).toHaveLength(2);
    expect(toShared.every((e) => e.irregular)).toBe(true);
  });

  it("marks an edge that skips a level", () => {
    const l = layout(tree([node("r", 3, ["deep"]), node("deep", 0)], ["r"]));
    expect(l.edges[0]?.irregular).toBe(true);
  });

  it("ignores edges to nodes that do not exist and self references", () => {
    const l = layout(tree([node("r", 1, ["a", "missing", "r"]), node("a", 0)], ["r"]));
    expect(l.edges).toHaveLength(1);
    expect(l.byId.size).toBe(2);
  });

  it("handles a single node", () => {
    const l = layout(tree([node("only", 0)], ["only"]));
    expect(l.byId.get("only")).toMatchObject({ radius: 0, x: 0, y: 0 });
    expect(l.extent).toBeGreaterThan(0);
  });

  it("derives x and y from angle and radius", () => {
    const l = layout(balanced);
    for (const p of l.nodes) {
      expect(p.x).toBeCloseTo(Math.cos(p.angle) * p.radius, 6);
      expect(p.y).toBeCloseTo(Math.sin(p.angle) * p.radius, 6);
    }
  });
});

describe("pathToRoot", () => {
  it("walks from a leaf up to the root", () => {
    expect(pathToRoot(layout(balanced), "a1")).toEqual(["a1", "a", "r"]);
  });

  it("returns just the node for a root", () => {
    expect(pathToRoot(layout(balanced), "r")).toEqual(["r"]);
  });
});

describe("scale", () => {
  it("grows the radius with the leaf count, so leaves do not merge into a line", () => {
    // 2,000 leaves need far more circumference than 4 do.
    const many = tree(
      [node("r", 1, Array.from({ length: 2000 }, (_, i) => `l${i}`)), ...Array.from({ length: 2000 }, (_, i) => node(`l${i}`, 0))],
      ["r"],
    );
    const few = layout(balanced);
    const lots = layout(many);
    expect(lots.ring).toBeGreaterThan(few.ring * 10);

    // Adjacent leaves must end up at least a few world units apart.
    const leaves = lots.nodes.filter((p) => p.node.level === 0).sort((a, b) => a.angle - b.angle);
    const gap = Math.hypot(leaves[1]!.x - leaves[0]!.x, leaves[1]!.y - leaves[0]!.y);
    expect(gap).toBeGreaterThan(4);
  });
});

describe("leafGap", () => {
  it("reports the real spacing at the outer ring, which decides the initial zoom", () => {
    const l = layout(balanced);
    const leaves = l.nodes.filter((p) => p.node.level === 0).sort((a, b) => a.angle - b.angle);
    const measured = Math.hypot(leaves[1]!.x - leaves[0]!.x, leaves[1]!.y - leaves[0]!.y);
    // chord vs arc differ slightly, so allow a little slack
    expect(l.leafGap).toBeGreaterThan(measured * 0.9);
    expect(l.leafGap).toBeLessThan(measured * 1.5);
  });

  it("is large for a small tree and small for a crowded one", () => {
    const crowded = tree(
      [node("r", 1, Array.from({ length: 3000 }, (_, i) => `l${i}`)), ...Array.from({ length: 3000 }, (_, i) => node(`l${i}`, 0))],
      ["r"],
    );
    expect(layout(balanced).leafGap).toBeGreaterThan(layout(crowded).leafGap);
  });
});

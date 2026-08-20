import { indexOf } from "../core/graph.js";
import type { Tree, TreeNode } from "../core/types.js";

/**
 * Radial layout: level is radius, angle is share of the circle.
 *
 * Each subtree gets an arc proportional to its leaf count, so dense branches get more
 * room than sparse ones instead of every child taking an equal slice. Computed once and
 * cached — never per frame.
 */
export interface Placed {
  node: TreeNode;
  x: number;
  y: number;
  angle: number;
  radius: number;
  /** Leaves below this node — the weight its arc was sized by. */
  leaves: number;
  /** Angular span in radians. Drives label density: a wide arc has room for a label. */
  arc: number;
  /** Not reachable from any root. Laid out regardless, or it would be invisible. */
  detached: boolean;
}

export interface Edge {
  from: Placed;
  to: Placed;
  /** Spans more than one ring, or leads to a node that has several parents. */
  irregular: boolean;
}

export interface Layout {
  nodes: Placed[];
  byId: Map<string, Placed>;
  edges: Edge[];
  /** Largest radius in use — what the camera has to fit. */
  extent: number;
  /** Distance between two levels, derived from the leaf count. */
  ring: number;
  /** Actual world-space distance between neighbouring leaves on the outer ring. */
  leafGap: number;
  /** First parent of each node, for path highlighting. */
  parentOf: Map<string, string>;
}

/**
 * World-space gap between two adjacent leaves. The outer ring's circumference has to fit
 * every leaf, so the radius follows from the leaf count rather than being a fixed number:
 * with a constant ring gap, 11,346 leaves land 0.3 units apart and merge into a solid
 * line no amount of zooming makes readable.
 */
const LEAF_GAP = 6;
const MIN_RING = 160;

/**
 * Expects a tree that passed `validate` without errors — in particular no cycles, which
 * would make this recurse forever. RAPTOR depth is structurally small (it grows with the
 * log of the corpus), so recursion is the readable choice.
 */
export function layout(tree: Tree): Layout {
  const index = indexOf(tree);
  const leaves = index.leafCounts();
  const top = index.topLevel;
  const roots = tree.roots.filter((r) => index.byId.has(r));

  const leafTotal = tree.nodes.filter((n) => index.isLeaf(n.id)).length;
  const outer = Math.max(MIN_RING, (leafTotal * LEAF_GAP) / (2 * Math.PI));
  const ring = outer / Math.max(1, top);

  // Several roots cannot all sit at radius 0, so push every ring out by a quarter.
  const offset = roots.length > 1 ? ring * 0.25 : 0;

  const byId = new Map<string, Placed>();
  const place = (id: string, from: number, to: number, detached: boolean): void => {
    const node = index.byId.get(id);
    if (!node || byId.has(id)) return; // a shared child keeps its first placement

    const angle = (from + to) / 2;
    const radius = offset + (top - node.level) * ring;
    byId.set(id, {
      node,
      angle,
      radius,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      leaves: leaves.get(id) ?? 1,
      arc: to - from,
      detached,
    });

    const children = index.childrenOf(id);
    const total = children.reduce((sum, c) => sum + (leaves.get(c) ?? 1), 0);
    let cursor = from;
    for (const child of children) {
      const width = ((leaves.get(child) ?? 1) / total) * (to - from);
      place(child, cursor, cursor + width, detached);
      cursor += width;
    }
  };

  // Roots first, then whatever they cannot reach. Orphans get their own arcs rather than
  // vanishing — reporting them and then hiding them would be pointless.
  const reached = index.reachableFrom(roots);
  const starts = [
    ...roots.map((id) => ({ id, detached: false })),
    ...tree.nodes.filter((n) => !reached.has(n.id)).map((n) => ({ id: n.id, detached: true })),
  ];

  const weight = starts.reduce((sum, s) => sum + (leaves.get(s.id) ?? 1), 0) || 1;
  let cursor = -Math.PI / 2; // start at the top of the circle
  for (const start of starts) {
    const width = ((leaves.get(start.id) ?? 1) / weight) * Math.PI * 2;
    place(start.id, cursor, cursor + width, start.detached);
    cursor += width;
  }

  const parentOf = new Map<string, string>();
  const edges: Edge[] = [];
  for (const node of tree.nodes) {
    const from = byId.get(node.id);
    for (const child of index.childrenOf(node.id)) {
      const parents = index.parentsOf(child);
      if (!parentOf.has(child)) parentOf.set(child, parents[0]!);
      const to = byId.get(child);
      if (!from || !to) continue;
      edges.push({ from, to, irregular: to.node.level !== node.level - 1 || parents.length > 1 });
    }
  }

  const placed = [...byId.values()];
  return {
    nodes: placed,
    byId,
    edges,
    parentOf,
    ring,
    leafGap: leafTotal > 1 ? (2 * Math.PI * outer) / leafTotal : outer,
    extent: Math.max(MIN_RING, ...placed.map((p) => p.radius)),
  };
}

/** Path from a node up to its root, the node itself first. */
export function pathToRoot(layout: Layout, id: string): string[] {
  const path = [id];
  let cursor = id;
  while (layout.parentOf.has(cursor)) {
    cursor = layout.parentOf.get(cursor)!;
    if (path.includes(cursor)) break;
    path.push(cursor);
  }
  return path;
}

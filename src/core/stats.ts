import { indexOf } from "./graph.js";
import type { Tree } from "./types.js";

export interface Stats {
  nodes: number;
  roots: number;
  leaves: number;
  /** Longest path from a root, in edges. */
  depth: number;
  /** [level, count], highest level first. */
  byLevel: [number, number][];
  /** Nodes with no parent that are not roots. */
  orphans: number;
  /** Nodes not reachable from any root — invisible in the graph. */
  unreachable: number;
}

/** Assumes a cycle-free tree, i.e. one that passed `validate` without errors. */
export function stats(tree: Tree): Stats {
  const index = indexOf(tree);

  const counts = new Map<number, number>();
  let leaves = 0;
  for (const node of tree.nodes) {
    counts.set(node.level, (counts.get(node.level) ?? 0) + 1);
    if (index.isLeaf(node.id)) leaves++;
  }

  let depth = 0;
  const reached = new Set<string>();
  let frontier = tree.roots.filter((r) => index.byId.has(r));
  for (const root of frontier) reached.add(root);
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const child of index.childrenOf(id)) {
        if (reached.has(child)) continue;
        reached.add(child);
        next.push(child);
      }
    }
    if (next.length) depth++;
    frontier = next;
  }

  return {
    nodes: tree.nodes.length,
    roots: tree.roots.length,
    leaves,
    depth,
    byLevel: [...counts].sort((a, b) => b[0] - a[0]),
    orphans: index.orphans(tree.roots).length,
    unreachable: tree.nodes.length - reached.size,
  };
}

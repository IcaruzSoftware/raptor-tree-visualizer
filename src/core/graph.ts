import type { Tree, TreeNode } from "./types.js";

/**
 * The relations every consumer of a tree needs, computed once.
 *
 * Validation, statistics and layout each used to derive these separately, which meant the
 * rule for what counts as a real edge — child exists, is not the node itself — lived in
 * three places and could drift apart in three ways.
 */
export class TreeIndex {
  readonly byId = new Map<string, TreeNode>();
  /** Edges that resolve, self-references dropped. Keyed by node id. */
  readonly children = new Map<string, string[]>();
  readonly parents = new Map<string, string[]>();
  /** Edges pointing at a node that does not exist, as "from -> to". */
  readonly dangling: string[] = [];
  /** Highest level present. 0 for a flat list of leaves. */
  readonly topLevel: number;

  constructor(nodes: TreeNode[]) {
    for (const node of nodes) this.byId.set(node.id, node);

    let top = 0;
    for (const node of nodes) {
      top = Math.max(top, node.level);
      let valid: string[] | undefined;
      for (const [i, child] of node.children.entries()) {
        if (child !== node.id && this.byId.has(child)) {
          // Only copy when something actually has to be dropped.
          if (valid) valid.push(child);
          continue;
        }
        this.dangling.push(`${node.id} -> ${child}`);
        valid ??= node.children.slice(0, i);
      }
      const kept = valid ?? node.children;
      this.children.set(node.id, kept);
      for (const child of kept) {
        const list = this.parents.get(child);
        if (list) list.push(node.id);
        else this.parents.set(child, [node.id]);
      }
    }
    this.topLevel = top;
  }

  childrenOf(id: string): string[] {
    return this.children.get(id) ?? [];
  }

  parentsOf(id: string): string[] {
    return this.parents.get(id) ?? [];
  }

  isLeaf(id: string): boolean {
    return this.childrenOf(id).length === 0;
  }

  /** Ids reachable by walking down from `roots`, the roots included. */
  reachableFrom(roots: readonly string[]): Set<string> {
    const seen = new Set(roots.filter((r) => this.byId.has(r)));
    const queue = [...seen];
    while (queue.length) {
      for (const child of this.childrenOf(queue.pop()!)) {
        if (seen.has(child)) continue;
        seen.add(child);
        queue.push(child);
      }
    }
    return seen;
  }

  /** Nodes with no parent that are not listed as roots — they hang off nothing. */
  orphans(roots: readonly string[]): string[] {
    const known = new Set(roots);
    return [...this.byId.keys()].filter((id) => !this.parents.has(id) && !known.has(id));
  }

  /** Nodes reached by more than one parent: a graph, not a tree. */
  shared(): string[] {
    return [...this.parents].filter(([, from]) => from.length > 1).map(([id]) => id);
  }

  /** Leaf count per subtree, used to weight the arc each branch gets. */
  leafCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    const walk = (id: string): number => {
      const cached = counts.get(id);
      if (cached !== undefined) return cached;
      counts.set(id, 1); // guard: a shared child must not be walked twice
      const children = this.childrenOf(id);
      const total = children.length ? children.reduce((sum, c) => sum + walk(c), 0) : 1;
      counts.set(id, total);
      return total;
    };
    for (const id of this.byId.keys()) walk(id);
    return counts;
  }
}

export const indexOf = (tree: Tree): TreeIndex => new TreeIndex(tree.nodes);

/**
 * The node's display name: its title when the adapter supplied one, else its text,
 * whitespace collapsed. Lives here rather than in the renderer because "meta.title is the
 * label" is a convention of the format, and the CLI wants it too.
 */
export function nodeLabel(node: TreeNode): string {
  const title = node.meta?.["title"];
  const raw = typeof title === "string" && title ? title : node.text;
  return raw.replace(/\s+/g, " ").trim();
}

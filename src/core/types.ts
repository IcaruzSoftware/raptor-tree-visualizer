export const FORMAT_VERSION = 1;

/**
 * A single node. `level` counts up from the leaves: 0 is a leaf, the root has the
 * highest level. That is the direction RAPTOR builds in — leaves are the source
 * chunks, every level above is a summary of the level below.
 */
export interface TreeNode {
  id: string;
  level: number;
  text: string;
  children: string[];
  /** Free-form, adapter-specific: title, document id, source URL, ... */
  meta?: Record<string, unknown>;
}

/**
 * `roots` is a list, not a single id. RAPTOR clusters the top level and regularly
 * leaves several nodes there, so a "tree" is really a forest.
 */
export interface Tree {
  name: string;
  roots: string[];
  nodes: TreeNode[];
}

export interface RaptorFile {
  raptorTreeVersion: number;
  /** What built the tree: "official", "llamaindex", "jsonl", ... */
  source: string;
  /** ISO 8601 */
  created?: string;
  trees: Tree[];
}

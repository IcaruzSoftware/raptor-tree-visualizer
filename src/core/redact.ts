import type { RaptorFile, Tree, TreeNode } from "./types.js";

/**
 * Replaces every text and metadata value with synthetic stand-ins, keeping the structure
 * byte-for-byte identical in shape: same ids, levels, child lists, roots, and roughly the
 * same text lengths.
 *
 * The point is being able to share a tree at all. Structure is what this tool renders and
 * what bug reports are about; the contents are usually someone's confidential corpus. A
 * redacted tree looks and behaves the same in the viewer and gives nothing away.
 */
export interface RedactOptions {
  seed?: number;
  /**
   * Keep the original node ids. Off by default: ids are routinely built from source
   * identifiers — `classic:0:1005230:0` names a document — and they are shown in the
   * detail panel. Turn it on only when the ids themselves carry nothing.
   */
  keepIds?: boolean;
}

export function redact(file: RaptorFile, options: RedactOptions = {}): RaptorFile {
  const random = splitmix(options.seed ?? 1);
  return {
    ...file,
    source: `${file.source} (redacted)`,
    trees: file.trees.map((tree, index) => redactTree(tree, random, index, options.keepIds ?? false)),
  };
}

function redactTree(tree: Tree, random: () => number, index: number, keepIds: boolean): Tree {
  const rename = new Map(tree.nodes.map((node, i) => [node.id, keepIds ? node.id : `t${index}n${i}`]));
  const renamed = (id: string) => rename.get(id) ?? id;
  return {
    name: keepIds ? tree.name : `tree-${index}`,
    roots: tree.roots.map(renamed),
    nodes: tree.nodes.map((node) => redactNode(node, random, renamed)),
  };
}

function redactNode(node: TreeNode, random: () => number, renamed: (id: string) => string): TreeNode {
  const title = phrase(random, 3 + Math.floor(random() * 6));
  const meta: Record<string, unknown> = { title };
  for (const key of Object.keys(node.meta ?? {})) {
    if (key === "title") continue;
    meta[key] = "redacted";
  }
  return {
    id: renamed(node.id),
    level: node.level,
    // Keep the length: it drives how the panel and the layout behave.
    text: fill(random, node.text.length, title),
    children: node.children.map(renamed),
    meta,
  };
}

/** Deterministic, so redacting the same tree twice gives the same file. */
function splitmix(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0;
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
    return ((z ^ (z >>> 15)) >>> 0) / 4294967296;
  };
}

// Deliberately bland and obviously synthetic — nobody should mistake a redacted tree for
// real content, but the labels still have to look like labels.
const WORDS = [
  "index", "cluster", "summary", "segment", "chapter", "section", "record", "entry",
  "overview", "notes", "reference", "appendix", "table", "figure", "listing", "example",
  "chunk", "layer", "branch", "leaf", "node", "corpus", "document", "passage",
];

function phrase(random: () => number, words: number): string {
  const picked = Array.from({ length: words }, () => WORDS[Math.floor(random() * WORDS.length)]!);
  return picked[0]!.charAt(0).toUpperCase() + picked[0]!.slice(1) + " " + picked.slice(1).join(" ");
}

function fill(random: () => number, length: number, opening: string): string {
  if (length === 0) return "";
  const parts = [opening];
  let size = opening.length;
  while (size < length) {
    const sentence = phrase(random, 6 + Math.floor(random() * 14)) + ".";
    parts.push(sentence);
    size += sentence.length + 1;
  }
  return parts.join(" ").slice(0, length);
}

import type { Tree } from "./types.js";

/**
 * One occurrence, not one node. A summary that mentions a term four times is four results,
 * the way an editor's search lists every hit in a file rather than just the filename.
 */
export interface Match {
  nodeId: string;
  /** Which string the hit is in: the node's title or its body text. */
  field: "title" | "text";
  /** Character offset within that string. */
  start: number;
  length: number;
}

export interface Results {
  matches: Match[];
  /** Total occurrences found, which can exceed `matches.length` when capped. */
  total: number;
  /** Nodes containing at least one occurrence — what the graph highlights. */
  nodes: Set<string>;
}

/** Shortest query worth running: one letter matches nearly everything and helps nobody. */
export const MIN_QUERY = 2;

/**
 * Offsets of every non-overlapping occurrence of `needle` in `haystack`. Both must already
 * be lower-cased if the search is meant to ignore case.
 */
export function occurrences(haystack: string, needle: string): number[] {
  if (needle.length < MIN_QUERY) return [];
  const found: number[] = [];
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    found.push(at);
    at = haystack.indexOf(needle, at + needle.length);
  }
  return found;
}

/**
 * Case-insensitive substring search over titles and texts.
 *
 * `lowered` caches the lower-cased haystacks, which matters: re-lowercasing 42 MB of text
 * on every keystroke is the difference between a responsive field and a stuttering one.
 */
export function findMatches(tree: Tree, query: string, limit = 500, lowered?: Lowered): Results {
  const needle = query.trim().toLowerCase();
  const empty: Results = { matches: [], total: 0, nodes: new Set() };
  if (needle.length < MIN_QUERY) return empty;

  const cache = lowered ?? lower(tree);
  const matches: Match[] = [];
  const nodes = new Set<string>();
  let total = 0;

  for (const node of tree.nodes) {
    const strings = cache.get(node.id);
    if (!strings) continue;
    for (const field of ["title", "text"] as const) {
      for (const at of occurrences(strings[field], needle)) {
        total++;
        nodes.add(node.id);
        if (matches.length < limit) {
          matches.push({ nodeId: node.id, field, start: at, length: needle.length });
        }
      }
    }
  }
  return { matches, total, nodes };
}

export type Lowered = Map<string, { title: string; text: string }>;

/** Build the lower-cased haystacks once per tree. */
export function lower(tree: Tree): Lowered {
  const cache: Lowered = new Map();
  for (const node of tree.nodes) {
    const title = node.meta?.["title"];
    cache.set(node.id, {
      title: (typeof title === "string" ? title : "").toLowerCase(),
      text: node.text.toLowerCase(),
    });
  }
  return cache;
}

export interface Snippet {
  before: string;
  hit: string;
  after: string;
  /** The hit did not start at the beginning of the source string. */
  truncatedStart: boolean;
  truncatedEnd: boolean;
}

/** A one-line excerpt: the hit with a few words either side, whitespace collapsed. */
export function snippet(source: string, start: number, length: number, words = 3): Snippet {
  const hit = source.slice(start, start + length);
  const before = wordsFromEnd(source.slice(0, start), words);
  const after = wordsFromStart(source.slice(start + length), words);
  return {
    before: before.text,
    hit,
    after: after.text,
    truncatedStart: before.truncated,
    truncatedEnd: after.truncated,
  };
}

function wordsFromEnd(text: string, words: number): { text: string; truncated: boolean } {
  const parts = text.split(/(\s+)/);
  const kept: string[] = [];
  let seen = 0;
  for (let i = parts.length - 1; i >= 0 && seen < words; i--) {
    const part = parts[i]!;
    kept.unshift(part);
    if (part.trim()) seen++;
  }
  const joined = kept.join("").replace(/\s+/g, " ");
  // trimStart only: the space next to the hit is meaningful
  return { text: joined.trimStart(), truncated: joined.trimStart().length < text.trim().length };
}

function wordsFromStart(text: string, words: number): { text: string; truncated: boolean } {
  const parts = text.split(/(\s+)/);
  const kept: string[] = [];
  let seen = 0;
  for (const part of parts) {
    if (seen >= words) break;
    kept.push(part);
    if (part.trim()) seen++;
  }
  const joined = kept.join("").replace(/\s+/g, " ");
  return { text: joined.trimEnd(), truncated: joined.trimEnd().length < text.trim().length };
}

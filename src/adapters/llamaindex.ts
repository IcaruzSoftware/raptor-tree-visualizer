import type { Tree, TreeNode } from "../core/types.js";

/** The one file in a persist directory that carries the nodes. */
export const DOCSTORE = "docstore.json";

export class LlamaIndexError extends Error {}

/**
 * Rebuilds a tree from a directory written by `RaptorRetriever.persist()`
 * (`llama-index-packs-raptor`), which is `StorageContext.persist()` and keeps no tree of
 * its own — the nodes go flat into `docstore.json` and the hierarchy survives only as
 * metadata.
 *
 * Two things about that metadata are easy to get wrong, both checked against a directory
 * the pack actually wrote rather than against its documentation:
 *
 * - A summary is created as `TextNode(metadata={"level": level})` where `level` is the
 *   level of the nodes it was summarised *from*, not its own. A summary of leaves
 *   therefore carries `level: 0`, so our level is theirs plus one.
 * - Leaves get only `parent_id` and no `level` key at all, which makes "no level" our
 *   level 0.
 *
 * There is no child list anywhere, so every edge is inverted out of `parent_id`. Roots are
 * the nodes without one — the single case where deriving roots by parent is right rather
 * than wrong, because here a missing parent is the top of the tree by construction and not
 * a node the clustering dropped.
 *
 * The reader is a callback so the caller supplies its own filesystem: the CLI reads paths,
 * the extension reads `vscode.Uri`s, and neither path flavour belongs in here.
 */
export async function readLlamaIndexTree(name: string, read: (file: string) => Promise<string>): Promise<Tree> {
  let raw: string;
  try {
    raw = await read(DOCSTORE);
  } catch (cause) {
    throw new LlamaIndexError(
      `no readable ${DOCSTORE} (${(cause as Error).message}). A LlamaIndex index is the directory RaptorRetriever.persist() wrote, which holds ${DOCSTORE} beside index_store.json.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new LlamaIndexError(`${DOCSTORE} is not valid JSON (${(cause as Error).message})`);
  }
  if (!isObject(parsed)) throw new LlamaIndexError(`${DOCSTORE} does not contain a JSON object`);

  const data = parsed["docstore/data"];
  if (!isObject(data)) {
    throw new LlamaIndexError(
      `${DOCSTORE} has no "docstore/data" object; keys present: ${Object.keys(parsed).join(", ") || "none"}`,
    );
  }

  const nodes: TreeNode[] = [];
  const parentOf = new Map<string, string>();
  let levelled = 0;

  for (const [key, entry] of Object.entries(data)) {
    const at = `${DOCSTORE}: node ${key}`;
    if (!isObject(entry)) throw new LlamaIndexError(`${at} is not an object`);
    const body = entry["__data__"];
    if (!isObject(body)) throw new LlamaIndexError(`${at} has no "__data__" object`);

    const id = typeof body["id_"] === "string" && body["id_"] ? body["id_"] : key;
    const text = body["text"];
    if (text !== undefined && typeof text !== "string") throw new LlamaIndexError(`${at}: text is not a string`);
    const metadata = isObject(body["metadata"]) ? body["metadata"] : {};

    const level = metadata["level"];
    if (level !== undefined && (!Number.isInteger(level) || (level as number) < 0)) {
      throw new LlamaIndexError(`${at}: metadata.level is ${JSON.stringify(level)}, expected a non-negative integer`);
    }
    if (level !== undefined) levelled++;

    const parent = metadata["parent_id"];
    if (parent !== undefined && typeof parent !== "string") {
      throw new LlamaIndexError(`${at}: metadata.parent_id is ${JSON.stringify(parent)}, expected a string`);
    }
    if (typeof parent === "string" && parent) parentOf.set(id, parent);

    nodes.push({
      id,
      level: level === undefined ? 0 : (level as number) + 1,
      text: (text as string) ?? "",
      children: [],
      ...withMeta(metadata, body),
    });
  }

  if (!nodes.length) throw new LlamaIndexError(`${DOCSTORE} has an empty "docstore/data"`);
  if (!levelled && !parentOf.size) {
    // The common mistake: pointing this at a persist directory from a plain index. The
    // files look identical, so name what was looked for rather than the file that is there.
    throw new LlamaIndexError(
      `${DOCSTORE} holds ${nodes.length} node(s) but none carries metadata.level or metadata.parent_id, so there is no hierarchy to draw. This looks like a persist directory from a plain LlamaIndex index rather than from RaptorRetriever/RaptorPack.`,
    );
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const [child, parent] of parentOf) {
    // A parent_id nobody wrote a node for leaves the child parentless but not a root, so
    // the validator reports it as an orphan instead of it quietly becoming one more root.
    byId.get(parent)?.children.push(child);
  }

  const roots = nodes.filter((node) => !parentOf.has(node.id)).map((node) => node.id);
  if (!roots.length) throw new LlamaIndexError("every node has a parent_id, so the tree has no root — that is a cycle, not a tree");

  // Sorted so the same directory always converts to byte-identical output; docstore order
  // is insertion order and would change with any reindex.
  for (const node of nodes) node.children.sort();
  nodes.sort((a, b) => b.level - a.level || a.id.localeCompare(b.id));

  return { name, roots: roots.sort(), nodes };
}

/**
 * Everything worth keeping from a node besides its text: the user's own metadata, minus
 * the two keys the pack uses for structure, plus the source document the node came from.
 * Empty values are dropped, as in the jsonl adapter.
 *
 * No title: a LlamaIndex node has no title field and nothing here stands in for one, so
 * `nodeLabel` falls back to the text rather than to a heuristic that would be wrong.
 */
function withMeta(metadata: Record<string, unknown>, body: Record<string, unknown>): { meta?: Record<string, unknown> } {
  const meta: Record<string, unknown> = {};
  for (const key of Object.keys(metadata).sort()) {
    if (key === "level" || key === "parent_id") continue;
    const value = metadata[key];
    if (value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
    meta[key] = value;
  }

  // NodeRelationship.SOURCE is spelled "1". On a leaf it names the document the chunk was
  // split from, which is how "whole documents were skipped" becomes visible in the viewer.
  const source = isObject(body["relationships"]) ? body["relationships"]["1"] : undefined;
  if (isObject(source) && typeof source["node_id"] === "string" && source["node_id"]) {
    meta["ref_doc_id"] = source["node_id"];
  }

  return Object.keys(meta).length ? { meta } : {};
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

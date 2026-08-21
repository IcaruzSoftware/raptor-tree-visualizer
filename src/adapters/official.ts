import type { Tree, TreeNode } from "../core/types.js";
import { PyGlobal, PyObject, readPickle } from "./pickle.js";

export class FormatError extends Error {}

/**
 * Reconstructs a tree from a pickle written by the official RAPTOR implementation
 * (`RetrievalAugmentation.save()`, which dumps a bare `raptor.tree_structures.Tree`).
 *
 * Node indices become string ids. A pickled Node does not know its own layer — only
 * `layer_to_nodes` does — so levels are derived by inverting that dict. Embeddings are
 * dropped: this format deliberately never carries them.
 */
export function readOfficialTree(bytes: Uint8Array, name: string): Tree {
  const top = readPickle(bytes);
  if (!(top instanceof PyObject) || baseName(top.cls) !== "Tree") {
    throw new FormatError(`not a RAPTOR tree: expected a pickled raptor.tree_structures.Tree at the top level, found ${describe(top)}`);
  }
  const state = asDict(top.state, "the Tree's attributes");
  const allNodes = asDict(state.get("all_nodes"), "all_nodes");
  const layers = asDict(state.get("layer_to_nodes"), "layer_to_nodes");

  const levelOf = new Map<PyObject, number>();
  let topLayer = 0;
  for (const [layer, members] of layers) {
    if (typeof layer !== "number" || !Number.isInteger(layer) || layer < 0) {
      throw new FormatError(`layer_to_nodes key is ${describe(layer)}, expected a non-negative int`);
    }
    topLayer = Math.max(topLayer, layer);
    for (const member of listOf(members, `layer_to_nodes[${layer}]`)) levelOf.set(asNode(member, `layer ${layer}`), layer);
  }

  const nodes: TreeNode[] = [];
  for (const py of allNodes.values()) {
    const node = asNode(py, "all_nodes");
    const attrs = asDict(node.state, "a Node's attributes");
    const index = attrs.get("index");
    const text = attrs.get("text");
    if (typeof index !== "number" || !Number.isInteger(index)) throw new FormatError(`Node.index is ${describe(index)}, expected an int`);
    if (typeof text !== "string") throw new FormatError(`node ${index}: text is ${describe(text)}, expected a string`);
    const level = levelOf.get(node);
    if (level === undefined) throw new FormatError(`node ${index} is in all_nodes but in no layer of layer_to_nodes, so its level is unknowable`);
    nodes.push({ id: String(index), level, text, children: childIds(attrs.get("children"), index) });
  }
  nodes.sort((a, b) => Number(a.id) - Number(b.id));

  // Prefer the explicit root list; older saves may lack it, but the top layer is the same thing.
  const rootSource = state.get("root_nodes") ?? layers.get(topLayer);
  const roots = listOf(rootSource, "root_nodes").map((member) => {
    const level = levelOf.get(asNode(member, "root_nodes"));
    // root_nodes holds the same memoized objects as layer_to_nodes, so this lookup cannot miss
    // on a genuine save; a miss means the pickle was assembled from disjoint Node objects.
    if (level === undefined) throw new FormatError("a root node is missing from layer_to_nodes");
    return idOf(member as PyObject);
  });
  if (!roots.length) throw new FormatError("the tree has no root nodes");

  return { name, roots, nodes };
}

function idOf(node: PyObject): string {
  return String(asDict(node.state, "a Node's attributes").get("index"));
}

function childIds(value: unknown, index: number): string[] {
  // Protocol 4+ pickles the set natively; protocol 2 spells it as a builtins.set([...]) call,
  // which the reader hands back as an inert placeholder.
  let items: unknown[];
  if (value instanceof Set) {
    items = [...value];
  } else if (value instanceof PyObject && baseName(value.cls) === "set" && Array.isArray(value.args[0])) {
    items = value.args[0];
  } else {
    throw new FormatError(`node ${index}: children is ${describe(value)}, expected a set of node indices`);
  }
  if (!items.every((item) => typeof item === "number" && Number.isInteger(item))) {
    throw new FormatError(`node ${index}: children contains something other than int indices`);
  }
  // Python set iteration order is arbitrary; sort so identical trees serialize identically.
  return (items as number[]).sort((a, b) => a - b).map(String);
}

function asNode(value: unknown, where: string): PyObject {
  if (value instanceof PyObject && baseName(value.cls) === "Node") return value;
  throw new FormatError(`${where} contains ${describe(value)}, expected raptor.tree_structures.Node instances`);
}

function asDict(value: unknown, what: string): Map<unknown, unknown> {
  if (value instanceof Map) return value;
  throw new FormatError(`${what} is ${describe(value)}, expected a dict`);
}

function listOf(value: unknown, what: string): unknown[] {
  if (Array.isArray(value)) return value;
  // Upstream's TreeBuilder actually assigns Dict[int, Node] to root_nodes and leaf_nodes; only
  // ClusterTreeBuilder's discarded local Tree uses lists. Both spellings occur, so accept both.
  if (value instanceof Map) return [...value.values()];
  throw new FormatError(`${what} is ${describe(value)}, expected a list of nodes`);
}

const baseName = (cls: string): string => cls.slice(cls.lastIndexOf(".") + 1);

function describe(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value instanceof PyObject) return `a ${value.cls} object`;
  if (value instanceof PyGlobal) return `the global ${value.path}`;
  if (value instanceof Map) return "a dict";
  if (value instanceof Set) return "a set";
  if (Array.isArray(value)) return "a list";
  if (value instanceof Uint8Array) return "bytes";
  return `a ${typeof value} (${JSON.stringify(value).slice(0, 40)})`;
}

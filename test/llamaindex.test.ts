import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DOCSTORE, LlamaIndexError, readLlamaIndexTree } from "../src/adapters/llamaindex.js";
import { indexOf, validate } from "../src/core/index.js";
import type { Tree } from "../src/core/types.js";

/**
 * Reads a committed persist directory, exactly as the CLI does. The fixtures were written
 * by the real `RaptorRetriever.persist()` (see fixtures/README.md), and their node ids are
 * fresh UUIDs from that run, so everything here is asserted structurally.
 */
const read = (dir: string, file = DOCSTORE) =>
  readLlamaIndexTree(dir, async (wanted) =>
    readFileSync(fileURLToPath(new URL(`./fixtures/${dir}/${wanted === DOCSTORE ? file : wanted}`, import.meta.url)), "utf8"),
  );

const raptor = () => read("llamaindex-persist");

describe("readLlamaIndexTree", () => {
  it("puts the leaves at level 0 and the summaries above them", async () => {
    // The off-by-one that makes or breaks this adapter: the pack labels a summary with the
    // level it summarised *from*, so its `level: 0` summaries are our level 1, and the
    // leaves — which carry no level key at all — are our level 0.
    const tree = await raptor();
    const byLevel = new Map<number, number>();
    for (const node of tree.nodes) byLevel.set(node.level, (byLevel.get(node.level) ?? 0) + 1);

    expect(tree.nodes).toHaveLength(32);
    expect([...byLevel].sort()).toEqual([
      [0, 25],
      [1, 6],
      [2, 1],
    ]);
    // The leaves are the input documents, unaltered.
    const leaves = tree.nodes.filter((node) => node.level === 0);
    expect(leaves.every((leaf) => !leaf.children.length)).toBe(true);
    expect(leaves.map((leaf) => leaf.text)).toContain("The onions were lifted in July and dried on racks in the open shed.");
  });

  it("makes the parentless nodes the roots", async () => {
    const tree = await raptor();
    const parents = indexOf(tree).parents;
    expect(tree.roots).toHaveLength(1);
    expect(tree.roots.every((id) => !parents.has(id))).toBe(true);
    expect(tree.nodes.find((node) => node.id === tree.roots[0])?.level).toBe(2);
  });

  it("inverts every parent_id into exactly one edge", async () => {
    const tree = await raptor();
    const docstore = JSON.parse(
      readFileSync(fileURLToPath(new URL("./fixtures/llamaindex-persist/docstore.json", import.meta.url)), "utf8"),
    ) as { "docstore/data": Record<string, { __data__: { metadata: Record<string, string> } }> };

    const wanted = new Set<string>();
    for (const [id, entry] of Object.entries(docstore["docstore/data"])) {
      const parent = entry.__data__.metadata["parent_id"];
      if (parent) wanted.add(`${parent} -> ${id}`);
    }
    const built = new Set(tree.nodes.flatMap((node) => node.children.map((child) => `${node.id} -> ${child}`)));
    expect(built).toEqual(wanted);
    // No child list exists in the file, so this is the whole hierarchy.
    expect(wanted.size).toBe(tree.nodes.length - tree.roots.length);
  });

  it("keeps the node's own metadata and the document it came from, and invents no title", async () => {
    const tree = await raptor();
    const leaf = tree.nodes.find((node) => node.level === 0)!;
    expect(leaf.meta).toMatchObject({ source: expect.stringMatching(/^doc-\d\d$/), ref_doc_id: expect.any(String) });
    // The two structural keys are consumed, not repeated as metadata.
    expect(Object.keys(leaf.meta!)).not.toContain("level");
    expect(Object.keys(leaf.meta!)).not.toContain("parent_id");
    // A LlamaIndex node has no title field, and guessing one would put a wrong label on
    // every node in the graph.
    expect(tree.nodes.some((node) => node.meta && "title" in node.meta)).toBe(false);
  });

  it("produces a tree the validator has nothing to say about", async () => {
    const tree = await raptor();
    expect(validate({ raptorTreeVersion: 1, source: "llamaindex", trees: [tree] }).issues).toEqual([]);
  });

  it("converts the same directory to the same bytes twice", async () => {
    // Docstore order is insertion order and changes on any reindex; a diff of two exports
    // should show what changed in the tree, not that.
    expect(JSON.stringify(await raptor())).toBe(JSON.stringify(await raptor()));
  });

  it("refuses a persist directory that carries no RAPTOR metadata", async () => {
    // The common mistake: a plain VectorStoreIndex writes the same five files.
    await expect(read("llamaindex-plain")).rejects.toThrow(LlamaIndexError);
    await expect(read("llamaindex-plain")).rejects.toThrow(/none carries metadata\.level or metadata\.parent_id/);
    await expect(read("llamaindex-plain")).rejects.toThrow(/plain LlamaIndex index/);
  });

  it("refuses a directory with no docstore.json and names the file it wanted", async () => {
    await expect(read("llamaindex-persist", "no-such-file.json")).rejects.toThrow(
      /no readable docstore\.json.*RaptorRetriever\.persist/s,
    );
  });

  it("refuses a docstore.json that is not one", async () => {
    const of = (text: string) => readLlamaIndexTree("t", async () => text);
    await expect(of("not json at all")).rejects.toThrow(/not valid JSON/);
    await expect(of("[]")).rejects.toThrow(/does not contain a JSON object/);
    await expect(of('{"docstore/metadata":{}}')).rejects.toThrow(/no "docstore\/data" object; keys present: docstore\/metadata/);
    await expect(of('{"docstore/data":{}}')).rejects.toThrow(/empty "docstore\/data"/);
  });

  it("says which node was malformed", async () => {
    const of = (data: unknown) => readLlamaIndexTree("t", async () => JSON.stringify({ "docstore/data": data }));
    await expect(of({ a: 1 })).rejects.toThrow(/node a is not an object/);
    await expect(of({ a: {} })).rejects.toThrow(/node a has no "__data__" object/);
    await expect(of({ a: { __data__: { metadata: { level: "1" } } } })).rejects.toThrow(/metadata\.level is "1"/);
    await expect(of({ a: { __data__: { metadata: { parent_id: 7 } } } })).rejects.toThrow(/metadata\.parent_id is 7/);
    await expect(of({ a: { __data__: { text: 3, metadata: { level: 0 } } } })).rejects.toThrow(/text is not a string/);
  });

  it("reports a parent that does not exist as an orphan rather than as a second root", async () => {
    // Deriving roots by "has no parent" would silently promote it, which is exactly how the
    // orphan finding got destroyed on a real tree once.
    const tree: Tree = await readLlamaIndexTree(
      "t",
      async () =>
        JSON.stringify({
          "docstore/data": {
            root: { __data__: { id_: "root", text: "top", metadata: { level: 0 } } },
            kept: { __data__: { id_: "kept", text: "a", metadata: { parent_id: "root" } } },
            lost: { __data__: { id_: "lost", text: "b", metadata: { parent_id: "gone" } } },
          },
        }),
    );
    expect(tree.roots).toEqual(["root"]);
    const issues = validate({ raptorTreeVersion: 1, source: "llamaindex", trees: [tree] }).issues;
    expect(issues.map((issue) => issue.code)).toEqual(["orphan"]);
    expect(issues[0]?.subjects).toEqual(["lost"]);
  });

  it("refuses a file in which every node has a parent", async () => {
    await expect(
      readLlamaIndexTree("t", async () =>
        JSON.stringify({
          "docstore/data": {
            a: { __data__: { id_: "a", text: "a", metadata: { parent_id: "b" } } },
            b: { __data__: { id_: "b", text: "b", metadata: { parent_id: "a", level: 0 } } },
          },
        }),
      ),
    ).rejects.toThrow(/no root/);
  });
});

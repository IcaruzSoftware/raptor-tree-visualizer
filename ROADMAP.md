# Roadmap

Ordered by how much each item widens who can use the tool. [`CONTEXT.md`](CONTEXT.md)
explains the design and the mistakes already made; this is what has not been done yet.

## Done: open the formats people actually have

`raptorTree.pickle` is a `CustomReadonlyEditorProvider` for `*.pkl` and `*.pickle` with
`priority: "option"`, registered alongside the unchanged `*.raptor-tree.json` editor.
`openCustomDocument` reads the bytes with `vscode.workspace.fs.readFile`, converts them
with `readOfficialTree`, and hands the webview the same `{type:"tree", name, text}` message
the JSON path sends — the renderer needed no change. A pickle the reader refuses is reported
rather than thrown: the editor opens on a page carrying the reader's own message and the way
back out, because anyone who points `workbench.editorAssociations` at this editor sends every
pickle here, models included, and a thrown error would leave them with VS Code's generic
failure and no hint.

Kept in mind for whoever touches it: `CustomTextEditorProvider` **cannot** be used for a
pickle. It is backed by a `TextDocument`, which decodes the file as text and destroys
binary content. Read-only is not a limitation either — this project never writes pickles.

Discoverability is the palette's job, not the manifest's: **RAPTOR: Open tree…** picks a file
and passes the view type to `vscode.openWith` explicitly, which also opens a save that carries
no extension at all — the official demo's `demo/cinderella`, which no `filenamePattern` can
match. Priority stays `option` on purpose: `.pkl` belongs to every pickle Python ever wrote,
and an extension that makes itself the default way to open one is a bad guest. A reader who
wants a double-click claims it with `workbench.editorAssociations`, documented in the README.

Verified by hand in the Extension Development Host: a 43-node pickle draws through **View:
Reopen with**.

## 1. A LlamaIndex adapter

`RaptorPack` stores no tree: nodes go flat into a vector store and the hierarchy survives
only as metadata. Read out of the `llama-index-packs-raptor` 0.4.2 source rather than the
documentation:

- Summary nodes are created with `metadata={"level": level}`, and each child gets
  `node.metadata["parent_id"] = summary_doc.id_`. There is **no child list** — every edge has
  to be inverted out of `parent_id`, and only summaries carry `level`.
- `RaptorRetriever.persist(persist_dir)` delegates to `StorageContext.persist`, which writes
  `docstore.json`, `index_store.json`, `graph_store.json` and `default__vector_store.json`
  (default store: the in-memory `SimpleVectorStore`). `docstore.json` is keyed
  `docstore/data`, `docstore/metadata`, `docstore/ref_doc_info`.
- **Still to check against a real persist directory before it is trusted.** Reading the
  package source settles the field names the pack sets; it does not settle what a different
  vector store (Chroma and friends) leaves in `docstore.json`, and that is where the adapter
  would break.
- A persist directory is a *folder*, and a custom editor cannot open a folder. This needs a
  command — `RAPTOR: Open LlamaIndex index…` — with a folder picker, converting to a tree in
  memory and opening it in a webview.

Roots here are the nodes without a `parent_id`, which is the one case where
`deriveRoots`-by-parent is correct rather than wrong; see the pitfalls section of
`CONTEXT.md` for why that distinction matters.

## 2. Publish

- **Marketplace:** publisher `IcaruzSoftware` is already reserved in `package.json`. Needs a
  Microsoft account and an Azure DevOps organisation, then `vsce login` and `vsce publish`.
  Note that global PATs retire on 1 December 2026 — set up Microsoft Entra ID
  authentication rather than a PAT if this happens later.
- **Open VSX** (`open-vsx.org`) as well, so users of VSCodium, Gitpod and Theia can install
  it. Needs only an Eclipse Foundation account.
- The `CHANGELOG.md` entry for the extension exists as an unreleased `1.1.0` section. Decide
  the version before publishing and set `package.json` to match.

## Smaller open items

- **The 50 MB question.** The extension sends `document.getText()` to the webview. On a 50 MB
  tree that serialisation may stall; it has not been tried. If it does, hand the webview an
  `asWebviewUri` for the file and `fetch` it there, with `localResourceRoots` pointing at the
  file's folder. The pickle editor makes this more pressing, since it holds the bytes and the
  converted tree in the extension host and then sends the tree as one JSON string.
- **A sidebar tree view.** The original plan had a `TreeView` beside the graph as an exact,
  keyboard-navigable second view with selection synced both ways. Worth it for accessibility;
  the graph alone is mouse-only.
- **Leaf bundling, if needed.** Zoomed out, 11,346 leaves are a solid ring. That is honest
  and zooming in works, but if it proves too empty the fallback is drawing a collar with a
  count that expands on click. Same layout, so the change is small.
- **Theme awareness.** The viewer is dark-only. Inside VS Code it should follow the editor
  theme via the `--vscode-*` CSS variables.

## Deliberately not planned

- Regex search, case-sensitivity and whole-word toggles. An editor has those; three switches
  nobody touches are worse than none.
- WebGL rendering. Canvas 2D holds 0.8 ms per frame at 12,485 nodes. The renderer sits behind
  an interface and can be swapped if a tree ever arrives that needs it, but nothing seen so
  far comes close.
- Writing any foreign format. This reads trees; it does not produce pickles.

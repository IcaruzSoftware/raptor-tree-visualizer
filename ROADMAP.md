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

## Done: a LlamaIndex adapter

`RaptorPack` stores no tree: nodes go flat into a vector store and the hierarchy survives
only as metadata. Checked against the `llama-index-packs-raptor` 0.4.2 source *and* against
a persist directory that pack actually wrote, which is committed as
`test/fixtures/llamaindex-persist/` and rebuilt by `test/fixtures/make_llamaindex.py`:

- Only `docstore.json` is read, under the key `docstore/data`, one entry per node with the
  node itself under `__data__`. The vector stores are embeddings, which this format never
  carries.
- Summary nodes are created with `metadata={"level": level}`, and each child gets
  `node.metadata["parent_id"] = summary_doc.id_`. There is **no child list** — every edge is
  inverted out of `parent_id`.
- The `level` on a summary is the level of the nodes it was built **from**, not its own, so a
  summary of leaves carries `level: 0`; a leaf carries no `level` key at all. Our level is
  therefore theirs plus one, and "no level" is level 0. The documentation says none of this,
  and getting it wrong buries the leaves one ring too far out with the summaries on top of
  them.
- Roots are the nodes without a `parent_id`, which here is right rather than wrong: a missing
  parent is the top of the tree by construction. A `parent_id` naming a node that does not
  exist leaves its child parentless *and* not a root, so the validator reports it as an
  orphan instead of it becoming a second root — see the pitfalls section of `CONTEXT.md` for
  the tree where that distinction destroyed the finding.
- The CLI dispatches on the path: an `import` input that is a *directory* is read as a
  persist directory, since none of the other readers takes one.
- A persist directory is a folder and a custom editor is always backed by a document, so the
  extension route is the command **RAPTOR: Open LlamaIndex index…** — a folder picker, an
  in-memory conversion, and `window.createWebviewPanel` rather than `vscode.openWith`. A
  failure is a message and no panel: nothing has been opened at that point, so unlike the
  pickle editor there is no tab to dead-end in.

**The honest caveat.** Only the default `SimpleVectorStore` layout is verified — that is what
`StorageContext.from_defaults()` gives you and what the pack's own example uses. A different
vector store (Chroma and friends) may put the nodes somewhere other than `docstore.json`, or
put different fields in it, and that is where this would break. It fails with a message
naming what it looked for rather than drawing something wrong.

## 1. Publish

- **Marketplace:** publisher `IcaruzSoftware` is already reserved in `package.json`. Needs a
  Microsoft account and an Azure DevOps organisation, then `vsce login` and `vsce publish`.
  Note that global PATs retire on 1 December 2026 — set up Microsoft Entra ID
  authentication rather than a PAT if this happens later.
- **Open VSX** (`open-vsx.org`) as well, so users of VSCodium, Gitpod and Theia can install
  it. Needs only an Eclipse Foundation account.
- `package.json` is at `1.1.0` and is deliberately not marked `"preview"`; `npm run publish` carries the same
  `--baseContentUrl`/`--baseImagesUrl` rewriting as `npm run package` — the marketplace renders
  `README.md` but resolves neither relative images nor relative links.
- Published as a normal release, not a preview and not `--pre-release`. The tests, the
  losslessness check and the frame times are the argument; a Preview badge on work this
  verified is false modesty, and the pre-release channel is invisible until a reader opts into
  it. What is genuinely unfinished — dark-only theming, no keyboard navigation, no vector
  store other than the LlamaIndex default — belongs in this file and in the README, not in a
  badge that says nothing specific.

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

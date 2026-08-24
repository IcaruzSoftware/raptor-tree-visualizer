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

## Done: the 50 MB wall, and why the split behind it is not worth building yet

`*.raptor-tree.json` was a `CustomTextEditorProvider`. VS Code will not load a `TextDocument`
over 50 MB: `getDocument` returns `undefined` and the tab dies on *Assertion Failed: Argument
is `undefined` or `null`* before any of this extension's code runs. It is now a
`CustomReadonlyEditorProvider` reading the bytes with `workspace.fs.readFile`, the shape the
pickle editor already had — both share one `TreeDocument`. The 51.6 MB tree opens.

Live reload was not dropped in the process. A readonly editor has no `TextDocument`, so
`onDidChangeTextDocument` is gone and a `FileSystemWatcher` on the one file takes its place,
disposed with the panel. The behaviour changes honestly: it redraws on the *saved* file rather
than on every keystroke, and in exchange it now catches writes from outside VS Code too.

**The IPC wall was measured and is not there.** On the development machine, sending the
whole file to the webview as one `postMessage` string costs, for the largest real tree
(51.6 MB): 62 ms to read and decode the bytes, 187 ms for the extension-host side of the RPC
serialisation, 54 ms to deserialise in the renderer, 38 ms for the structured clone into the
iframe, and 72 ms for the webview's own `JSON.parse` — under 0.42 s end to end, of which
about 190 ms blocks the extension host. Through the provider itself, a 40 MB / 27,999-node
tree is drawing 0.36 s after the handshake. `neutral.pkl`, 29 MB of pickle converted to 29 MB
of JSON in memory and never before tried through this path, adds 110 ms of unpickling and
121 ms of `JSON.stringify` on top and is otherwise the same. So `asWebviewUri` plus `fetch`
in the webview — which would also need `localResourceRoots` extended to the file's own
directory and `connect-src` added to a CSP that is `default-src 'none'` today — buys a few
hundred milliseconds once per open, and was **not** built. YAGNI.

**Splitting structure from text is deliberately deferred.** Measured on the 40.5 MB capped
tree: `id` + `level` + `children` + `title` is 3.03 MB (7%), the rest of `meta` 7.0 MB (17%),
and text 30.4 MB (75%). Sending structure only would cut 93% of the payload, and it still is
not the next thing to do:

- **Search would break on exactly the trees that need it.** Search runs entirely in the
  webview over `node.text` with a cached lower-cased haystack (`src/core/search.ts`, driven
  from `src/view/app.ts`). Structure-only means search has to move into the extension host,
  which is a far larger change than the split itself and the real cost of this item.
- **Labels are not free either.** `nodeLabel` falls back to `node.text` when `meta.title` is
  absent. Trees from the official pickle and from LlamaIndex carry no titles at all, so a
  structure-only payload would have to ship a label excerpt per node or those trees would
  render unlabelled — which the size arithmetic above quietly assumes away.
- **Format variant A is chosen if it ever happens.** The file stays one file, and offset-based
  lazy text lives in the extension. A `tree-text.jsonl` sidecar is rejected: the format is
  published and foreign trees arrive in one piece, so a two-file format would break every
  reader that already exists to save bytes in one host.
- **The trigger for revisiting it.** With `JSON.parse` the ceiling is V8's maximum string
  length, roughly 512 MB, so the report's 200 MB target is already met and its one million
  nodes / 2.2 GB target is not and cannot be — that needs an incremental parser, at which
  point the split comes with it.

## Smaller open items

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

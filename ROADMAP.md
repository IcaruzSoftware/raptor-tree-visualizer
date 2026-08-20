# Roadmap

Ordered by how much each item widens who can use the tool. [`CONTEXT.md`](CONTEXT.md)
explains the design and the mistakes already made; this is what has not been done yet.

## 1. Open the formats people actually have

**The gap.** The extension registers a custom editor for `*.raptor-tree.json`, a format
that only exists because this project invented it. Someone running the official
implementation has a `tree.pkl` written by `RetrievalAugmentation.save()`, so today they
must convert with the CLI before the extension does anything at all. That halves the point
of shipping an extension.

Everything needed already exists: `src/adapters/pickle.ts` reads protocols 2–5 without
executing anything, and `src/adapters/official.ts` rebuilds a tree from it. Only the editor
registration is missing.

**What to do**

- Register a *second* provider for `*.pkl` and `*.pickle` with `priority: "option"`, so the
  editor is offered through **View: Reopen with** rather than claiming every pickle on the
  machine. `"default"` would hijack unrelated files.
- Read the bytes, run them through `readOfficialTree`, and hand the resulting tree to the
  webview in the same shape the current path sends — the renderer needs no changes.
- Keep the existing `*.raptor-tree.json` editor as it is.

**The trap that will cost an hour if missed**

`CustomTextEditorProvider` **cannot** be used here. It is backed by a `TextDocument`, which
decodes the file as text and destroys binary content. Binary formats need
`CustomReadonlyEditorProvider` (read-only is right — we never write pickles) with an
`openCustomDocument` that reads the bytes itself, typically via
`vscode.workspace.fs.readFile`. Both providers can be registered side by side from the same
`activate`.

**Acceptance**

- `test/fixtures/tree-proto4.pkl` opens as a graph through *Reopen with*.
- `test/fixtures/malicious.pkl` is refused with the reader's message and creates no file.
- Opening an unrelated `.pkl` does *not* silently pick our editor.
- A test in the style of `test/extension.test.ts` asserts both providers are registered and
  that the manifest announces exactly them.

## 2. A LlamaIndex adapter

`RaptorPack` stores no tree: nodes go flat into a vector store and the hierarchy survives
only as `level` and `parent_id` metadata. Two consequences:

- The hierarchy has to be rebuilt from that metadata, and **the field names differ by vector
  store**. This is still a guess and must be checked against a real persist directory before
  it is trusted. Do not write it from the documentation alone.
- A persist directory is a *folder*, and a custom editor cannot open a folder. This needs a
  command — `RAPTOR: Open LlamaIndex index…` — with a folder picker, converting to a tree in
  memory and opening it in a webview.

Roots here are the nodes without a `parent_id`, which is the one case where
`deriveRoots`-by-parent is correct rather than wrong; see the pitfalls section of
`CONTEXT.md` for why that distinction matters.

## 3. Publish

- **Marketplace:** publisher `IcaruzSoftware` is already reserved in `package.json`. Needs a
  Microsoft account and an Azure DevOps organisation, then `vsce login` and `vsce publish`.
  Note that global PATs retire on 1 December 2026 — set up Microsoft Entra ID
  authentication rather than a PAT if this happens later.
- **Open VSX** (`open-vsx.org`) as well, so users of VSCodium, Gitpod and Theia can install
  it. Needs only an Eclipse Foundation account.
- Add a `CHANGELOG.md` entry for the extension and bump the version. `1.0.0` currently
  describes the standalone viewer only.

## Smaller open items

- **The 50 MB question.** The extension sends `document.getText()` to the webview. On a 50 MB
  tree that serialisation may stall; it has not been tried. If it does, hand the webview an
  `asWebviewUri` for the file and `fetch` it there, with `localResourceRoots` pointing at the
  file's folder. Item 1 makes this more pressing, since pickles are read as bytes anyway.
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

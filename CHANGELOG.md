# Changelog

## Unreleased — the VS Code extension

Proposed as `1.1.0`: a new feature, nothing removed and nothing renamed. `package.json` still
says `1.0.0` — bump it when this is released, since the number is what the marketplace shows.

- Custom editor for `*.raptor-tree.json`: opening one shows the graph instead of raw JSON, and
  editing the file in a text editor updates the view live.
- Custom editor for the official implementation's `*.pkl` / `*.pickle`, so a
  `RetrievalAugmentation.save()` tree opens without being converted first. Offered through
  **View: Reopen with** rather than claiming every pickle on the machine, read-only, and read
  by the same opcode interpreter as the CLI — nothing in the file is executed. A pickle that is
  not a RAPTOR tree is refused with the reader's own message, shown in the editor with the way
  back out. Point `workbench.editorAssociations` at `raptorTree.pickle` to open every `.pkl`
  in the graph without the picker.
- **RAPTOR: Open tree…** and **RAPTOR: Open example tree** in the command palette. The former
  takes any file, whatever it is called, which is the only way in for a `save()` that wrote no
  extension at all.
- The webview runs under `default-src 'none'` with one nonced script: no network access of any
  kind, so nothing about a tree leaves the machine.

## 1.0.0 — 2026-08-20

First release of the standalone viewer. The VS Code extension is not part of it yet.

### The format

- `*.raptor-tree.json`: one file, several trees, `roots` as a list because RAPTOR routinely
  leaves more than one. Embeddings deliberately excluded — they are most of the bytes and
  none of the picture.
- Validation with two severities. `error` means the file cannot be drawn (a cycle would
  loop the layout); everything else is a `warning` that is reported and blocks nothing,
  because the odd tree is the one worth opening.
- Statistics per tree: nodes, roots, leaves, depth, level distribution, orphans, and nodes
  unreachable from any root.

### Adapters

- `official`: pickle from `parthsarthi03/raptor`, protocols 2–5. Read by an opcode
  interpreter that cannot execute anything — no Python unpickler, no allow-list, nothing to
  gap. Verified against a fixture that would run `os.system` under `pickle.load`.
- `jsonl`: one JSON node per line, with configurable field names. Verified lossless against
  18,965 real nodes: 42,661,810 characters in, 42,661,810 out.

### Viewer

- Radial layout, level as radius, arcs weighted by leaf count. The ring gap follows from the
  leaf count so the outer circumference can seat every leaf, and the opening zoom follows
  from the same number.
- Canvas 2D with view culling, measured at 0.8 ms per frame on 12,485 nodes and 3.2 ms with
  the whole tree on screen — no WebGL, no spatial index.
- Labels wrap over up to five lines, are dropped on collision, and are click targets in
  their own right.
- Search marks matching nodes in the graph and lists every occurrence in a results column
  with context, one line each; clicking a result opens the node and marks the occurrence in
  its text.
- Detail panel with the path from the root, metadata, and the node's full text.

### Tooling

- `raptor-tree validate | import | redact`.
- `redact` replaces every text, metadata value and id with synthetic stand-ins while keeping
  the structure identical, so a confidential tree can still be shared or screenshotted. It
  reports the same validation issues as the original — hiding a finding would misrepresent
  it.

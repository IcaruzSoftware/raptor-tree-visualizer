import { basename, dirname } from "node:path";

import * as vscode from "vscode";

import { readLlamaIndexTree } from "../adapters/llamaindex.js";
import { readOfficialTree } from "../adapters/official.js";
import { FORMAT_VERSION, type RaptorFile, type Tree } from "../core/index.js";

/** Matches the `viewType`s declared in package.json under `contributes.customEditors`. */
const VIEW_TYPE = "raptorTree.viewer";
const PICKLE_VIEW_TYPE = "raptorTree.pickle";

/** Shared by both providers: the layout of a 12,000-node tree is not worth rebuilding on a tab switch. */
const EDITOR_OPTIONS = {
  webviewOptions: { retainContextWhenHidden: true },
  supportsMultipleEditorsPerDocument: false,
};

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, new Viewer(context.extensionUri), EDITOR_OPTIONS),
    vscode.window.registerCustomEditorProvider(PICKLE_VIEW_TYPE, new PickleViewer(context.extensionUri), EDITOR_OPTIONS),
    vscode.commands.registerCommand("raptorTree.openExample", () => openExample(context.extensionUri)),
    vscode.commands.registerCommand("raptorTree.openTree", openTree),
    vscode.commands.registerCommand("raptorTree.openLlamaIndex", () => openLlamaIndex(context.extensionUri)),
  );
}

/**
 * A read-only custom editor for `*.raptor-tree.json`.
 *
 * `CustomReadonlyEditorProvider`, not the text variant, even though the file is text.
 * A `CustomTextEditorProvider` is backed by a `TextDocument`, and VS Code refuses to load
 * one over 50 MB: `getDocument` returns `undefined` and the editor dies on an assertion
 * before any of our code runs. Real trees pass that mark — the tree this project was built
 * against is 51.6 MB — so the bytes are read here instead, exactly as the pickle editor
 * already reads its own.
 */
class Viewer implements vscode.CustomReadonlyEditorProvider<TreeDocument> {
  constructor(private readonly root: vscode.Uri) {}

  openCustomDocument(uri: vscode.Uri): TreeDocument {
    // Nothing is read here. The file is read per send instead, so the extension host never
    // holds a second copy of a 50 MB tree between reloads.
    return new TreeDocument(uri);
  }

  resolveCustomEditor(document: TreeDocument, panel: vscode.WebviewPanel): void {
    const path = document.uri.fsPath;
    const send = mount(panel, this.root, basename(path), async () =>
      new TextDecoder().decode(await vscode.workspace.fs.readFile(document.uri)),
    );

    // Live reload survives the move off `TextDocument`, which is what `onDidChangeTextDocument`
    // used to give us. It now fires on the saved file rather than on every keystroke, and in
    // exchange it also catches writes from outside VS Code — a regenerated tree, a CLI run.
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(dirname(path)), basename(path)),
    );
    watcher.onDidChange(() => send());
    panel.onDidDispose(() => watcher.dispose());
  }
}

/**
 * A read-only custom editor for `*.pkl` / `*.pickle` written by the official
 * implementation's `RetrievalAugmentation.save()`.
 *
 * `CustomReadonlyEditorProvider`, not the text variant: a `TextDocument` decodes the file
 * as text and destroys binary content, so the bytes have to be read here. Read-only is not
 * a limitation either — this project never writes pickles.
 *
 * Registered with `priority: "option"` in the manifest, so an unrelated pickle still opens
 * in whatever the user had before and this editor is offered via *View: Reopen with*.
 * A reader who works with trees all day can claim `*.pkl` outright through
 * `workbench.editorAssociations`, which is their decision to make and not ours.
 */
class PickleViewer implements vscode.CustomReadonlyEditorProvider<TreeDocument> {
  constructor(private readonly root: vscode.Uri) {}

  async openCustomDocument(uri: vscode.Uri): Promise<TreeDocument> {
    const name = basename(uri.fsPath);
    const bytes = await vscode.workspace.fs.readFile(uri);

    let tree;
    try {
      tree = readOfficialTree(bytes, name.replace(/\.[^.]+$/, ""));
    } catch (cause) {
      // Reported, not thrown. Anyone who points editorAssociations at this editor sends
      // every pickle here, trees and models alike, and throwing would leave them in a tab
      // showing VS Code's generic failure with no hint of what to do about it.
      const message = `${name}: ${(cause as Error).message}`;
      void vscode.window.showErrorMessage(message);
      return new TreeDocument(uri, undefined, message);
    }

    return new TreeDocument(uri, asFile(tree, "official"));
  }

  resolveCustomEditor(document: TreeDocument, panel: vscode.WebviewPanel): void {
    if (document.error !== undefined) {
      // No script and no viewer bundle: there is nothing to draw and nothing to interact with.
      panel.webview.html = refusal(document.error);
      return;
    }
    mount(panel, this.root, basename(document.uri.fsPath), () => document.text as string);
  }
}

/**
 * Shared by both editors. `text` is the converted tree for a format that has no file to
 * re-read — a pickle — and stays undefined for `*.raptor-tree.json`, which is read from
 * disk on every send. `error` carries a reader's refusal instead of a tree.
 */
class TreeDocument implements vscode.CustomDocument {
  constructor(
    readonly uri: vscode.Uri,
    readonly text?: string,
    readonly error?: string,
  ) {}

  dispose(): void {}
}

/**
 * Shown in place of the graph when the reader refuses a pickle. Carries the reader's own
 * message, which names the opcode, offset or field that failed, and the way back out.
 */
function refusal(message: string): string {
  const escape = (text: string) =>
    text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] as string);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
<title>Not a RAPTOR tree</title>
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground);
         display: grid; place-content: center; height: 100vh; margin: 0; text-align: center; }
  div { max-width: 44rem; padding: 0 2rem; }
  code { font-family: var(--vscode-editor-font-family); color: var(--vscode-errorForeground);
         display: block; margin: 1.5rem 0; overflow-wrap: anywhere; }
  p.hint { color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
<div>
  <p>This file could not be read as a RAPTOR tree.</p>
  <code>${escape(message)}</code>
  <p class="hint">Nothing in the file was executed and nothing was written. If it is a pickle
  of something else, use <strong>View: Reopen with</strong> to open it in another editor.</p>
</div>
</body>
</html>`;
}

/**
 * Points a panel at the bundled viewer and wires the handshake. Returns a function that
 * re-sends the file, for the one document type that can change under us.
 */
function mount(
  panel: vscode.WebviewPanel,
  root: vscode.Uri,
  name: string,
  text: () => string | Promise<string>,
): () => Promise<void> {
  const media = vscode.Uri.joinPath(root, "media");
  panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
  panel.webview.html = page(panel.webview, media);

  const send = async () => {
    try {
      await panel.webview.postMessage({ type: "tree", name, text: await text() });
    } catch (cause) {
      // A file that vanished or turned unreadable between opening and reloading. The panel
      // keeps whatever it last drew, so the message is the only place this can be said.
      void vscode.window.showErrorMessage(`${name}: ${(cause as Error).message}`);
    }
  };

  // The webview asks once it has a listener; posting earlier would be dropped.
  const ready = panel.webview.onDidReceiveMessage((message: { type?: string }) => {
    if (message?.type === "ready") void send();
  });
  panel.onDidDispose(() => ready.dispose());
  return send;
}

/**
 * The palette route into both editors, and the only route into a tree whose filename no
 * pattern can match: `RetrievalAugmentation.save()` enforces no extension at all, and the
 * official demo writes `demo/cinderella`. Passing an explicit `viewType` to
 * `vscode.openWith` bypasses the manifest's selectors, so any file the reader picks opens.
 */
async function openTree(): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    title: "Open RAPTOR tree",
    openLabel: "Open as tree",
    canSelectMany: false,
    filters: {
      "RAPTOR trees": ["raptor-tree.json", "pkl", "pickle"],
      "All files": ["*"],
    },
  });
  const uri = picked?.[0];
  if (!uri) return;

  // A pickle is the assumption for anything that is not our own format, which is what the
  // official implementation writes and what an extension-less save is far likelier to be.
  const json = uri.fsPath.endsWith(".raptor-tree.json");
  await vscode.commands.executeCommand("vscode.openWith", uri, json ? VIEW_TYPE : PICKLE_VIEW_TYPE);
}

/**
 * The LlamaIndex route. A persist directory is a *folder*, and a custom editor is always
 * backed by a document, so there is nothing here for `vscode.openWith` to open: the honest
 * answer is a panel of our own with the converted tree held in memory.
 *
 * A failure is only a message here, unlike the pickle editor's refusal page. Nothing has
 * been opened yet at that point, so there is no tab to dead-end in — and the reader picked
 * a folder deliberately rather than double-clicking a file that happened to be sent here.
 */
async function openLlamaIndex(root: vscode.Uri): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    title: "Open LlamaIndex index",
    openLabel: "Open as tree",
    canSelectMany: false,
    canSelectFiles: false,
    canSelectFolders: true,
  });
  const dir = picked?.[0];
  if (!dir) return;

  const name = basename(dir.fsPath);
  let tree: Tree;
  try {
    tree = await readLlamaIndexTree(name, async (file) =>
      new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(dir, file))),
    );
  } catch (cause) {
    void vscode.window.showErrorMessage(`${name}: ${(cause as Error).message}`);
    return;
  }

  const panel = vscode.window.createWebviewPanel("raptorTree.llamaIndex", name, vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true,
  });
  const text = asFile(tree, "llamaindex");
  mount(panel, root, name, () => text);
}

/**
 * Serialised here rather than sent as an object: the webview protocol carries the file as
 * JSON text already, so the renderer needs no change and there is one code path in it.
 */
function asFile(tree: Tree, source: string): string {
  const file: RaptorFile = { raptorTreeVersion: FORMAT_VERSION, source, trees: [tree] };
  return JSON.stringify(file);
}

async function openExample(root: vscode.Uri): Promise<void> {
  const example = vscode.Uri.joinPath(root, "examples", "strawberry.raptor-tree.json");
  await vscode.commands.executeCommand("vscode.openWith", example, VIEW_TYPE);
}

function page(webview: vscode.Webview, media: vscode.Uri): string {
  const script = webview.asWebviewUri(vscode.Uri.joinPath(media, "viewer.js"));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(media, "viewer.css"));
  const nonce = randomNonce();

  // Strict CSP: no remote anything, and only the one script carrying this nonce may run.
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${webview.cspSource}`,
  ].join("; ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>RAPTOR tree</title>
<link rel="stylesheet" href="${style}" />
</head>
<body>
<header>
  <strong>RAPTOR Tree Visualizer</strong>
  <input type="file" id="file" accept=".json" />
  <select id="tree" hidden></select>
  <input type="search" id="search" placeholder="Search text or id…" />
  <span id="hits"></span>
  <button id="reset">Reset view</button>
  <span id="perf"></span>
</header>

<aside id="results"><div class="grip" id="grip-results"></div></aside>

<main>
  <canvas id="canvas"></canvas>
  <div id="drop">
    <p>Loading…</p>
  </div>
</main>

<aside>
  <div class="grip" id="grip-detail"></div>
  <div id="status"></div>
  <div id="issues"></div>
  <div id="detail"><p class="hint">Loading…</p></div>
</aside>

<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

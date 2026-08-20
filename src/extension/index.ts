import { basename } from "node:path";

import * as vscode from "vscode";

/** Matches the `viewType` declared in package.json under `contributes.customEditors`. */
const VIEW_TYPE = "raptorTree.viewer";

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, new Viewer(context.extensionUri), {
      // Rebuilding the layout of a 12,000-node tree on every tab switch would be wasteful,
      // and the reader's zoom and selection are worth keeping.
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    }),
    vscode.commands.registerCommand("raptorTree.openExample", () => openExample(context.extensionUri)),
  );
}

/**
 * A read-only custom editor for `*.raptor-tree.json`.
 *
 * `CustomTextEditorProvider` rather than the binary variant: the file is text, so VS Code
 * handles reading, encoding and dirty state, and edits made in a plain text editor show up
 * here immediately.
 */
class Viewer implements vscode.CustomTextEditorProvider {
  constructor(private readonly root: vscode.Uri) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const media = vscode.Uri.joinPath(this.root, "media");
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    panel.webview.html = page(panel.webview, media);

    const send = () =>
      void panel.webview.postMessage({
        type: "tree",
        name: basename(document.uri.fsPath),
        text: document.getText(),
      });

    // The webview asks once it has a listener; posting earlier would be dropped.
    const ready = panel.webview.onDidReceiveMessage((message: { type?: string }) => {
      if (message?.type === "ready") send();
    });
    const changed = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() === document.uri.toString()) send();
    });

    panel.onDidDispose(() => {
      ready.dispose();
      changed.dispose();
    });
  }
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

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { validate } from "../src/core/index.js";

/**
 * Loads the built extension bundle with a stub for `vscode`, which only exists inside the
 * extension host. This cannot replace opening the editor by hand, but it does catch the
 * failure that costs the most time: the manifest and the code drifting apart, so VS Code
 * announces a view type or a command that nothing implements.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

/** The subset of `CustomReadonlyEditorProvider` the editor tests drive. */
interface ReadonlyProvider {
  openCustomDocument(uri: { fsPath: string }): TreeDocument | Promise<TreeDocument>;
  resolveCustomEditor(document: TreeDocument, panel: Panel): void;
  /** Present only on a `CustomTextEditorProvider`, which is the regression to prevent. */
  resolveCustomTextEditor?: unknown;
}

interface TreeDocument {
  uri?: { fsPath: string };
  text?: string;
  error?: string;
}

/**
 * Enough of a `WebviewPanel` for `resolveCustomEditor` to write its html into, and to play
 * the webview's half of the handshake: `mount` only posts the tree once the page has said
 * it is listening, so `ready()` is how a test gets at what would have been sent.
 */
function panelStub() {
  const posted: { type?: string; name?: string; text?: string }[] = [];
  let listener: ((message: unknown) => void) | undefined;
  return {
    posted,
    // The tree is read from disk per send now, so the handshake settles a microtask later.
    ready: async () => {
      listener?.({ type: "ready" });
      await new Promise((resolve) => setImmediate(resolve));
    },
    webview: {
      html: "",
      options: {} as Record<string, unknown>,
      asWebviewUri: (uri: unknown) => uri,
      cspSource: "vscode-webview:",
      postMessage: (message: { type?: string }) => {
        posted.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (handler: (message: unknown) => void) => {
        listener = handler;
        return { dispose: () => {} };
      },
    },
    onDidDispose: () => ({ dispose: () => {} }),
  };
}

type Panel = ReturnType<typeof panelStub>;

interface Registered {
  editors: string[];
  providers: Map<string, unknown>;
  commands: string[];
  handlers: Map<string, (...args: unknown[]) => unknown>;
  executed: unknown[][];
  errors: string[];
  disposed: number;
  /** What the next `showOpenDialog` returns; `undefined` stands for a cancelled picker. */
  pick?: { fsPath: string }[];
  dialogs: number;
  /** The options the last picker was opened with — file picker or folder picker. */
  dialogOptions?: Record<string, unknown>;
  /** Panels created outside a custom editor: the LlamaIndex command's own webview. */
  panels: { viewType: string; title: string; panel: Panel }[];
  /** File watchers, which is how live reload survives without a `TextDocument`. */
  watchers: { pattern: unknown; changed?: () => void; disposed: boolean }[];
}

function activateWithStub(): Registered {
  const seen: Registered = {
    editors: [],
    providers: new Map(),
    commands: [],
    handlers: new Map(),
    executed: [],
    errors: [],
    disposed: 0,
    dialogs: 0,
    panels: [],
    watchers: [],
  };
  const disposable = { dispose: () => void seen.disposed++ };

  const stub = {
    window: {
      registerCustomEditorProvider(viewType: string, provider: unknown) {
        seen.editors.push(viewType);
        seen.providers.set(viewType, provider);
        return disposable;
      },
      showErrorMessage(message: string) {
        seen.errors.push(message);
        return Promise.resolve(undefined);
      },
      showOpenDialog(options: Record<string, unknown>) {
        seen.dialogs++;
        seen.dialogOptions = options;
        return Promise.resolve(seen.pick);
      },
      createWebviewPanel(viewType: string, title: string, _column: unknown, _options: unknown) {
        const panel = panelStub();
        seen.panels.push({ viewType, title, panel });
        return panel;
      },
    },
    commands: {
      registerCommand(command: string, handler: (...args: unknown[]) => unknown) {
        seen.commands.push(command);
        seen.handlers.set(command, handler);
        return disposable;
      },
      executeCommand: (...args: unknown[]) => {
        seen.executed.push(args);
        return Promise.resolve();
      },
    },
    workspace: {
      // The real thing reads the bytes; reading them off disk is the same contract.
      fs: { readFile: (uri: { fsPath: string }) => Promise.resolve(new Uint8Array(readFileSync(uri.fsPath))) },
      createFileSystemWatcher(pattern: unknown) {
        const watcher = { pattern, changed: undefined as undefined | (() => void), disposed: false };
        seen.watchers.push(watcher);
        return {
          onDidChange: (handler: () => void) => {
            watcher.changed = handler;
            return disposable;
          },
          dispose: () => void (watcher.disposed = true),
        };
      },
    },
    // Real enough that a reader built from `joinPath` finds files on disk, which is what
    // the LlamaIndex command does to every file in a persist directory.
    RelativePattern: class {
      constructor(
        readonly base: unknown,
        readonly pattern: string,
      ) {}
    },
    Uri: {
      file: (fsPath: string) => ({ scheme: "file", fsPath }),
      joinPath: (base: { fsPath?: string }, ...parts: string[]) => ({
        ...base,
        fsPath: base.fsPath ? join(base.fsPath, ...parts) : join(...parts),
        parts,
      }),
    },
    ViewColumn: { Active: -1 },
  };

  const require_ = createRequire(import.meta.url);
  const Module = require_("node:module") as { _load(request: string, ...rest: unknown[]): unknown };
  const original = Module._load;
  Module._load = function (request: string, ...rest: unknown[]) {
    if (request === "vscode") return stub;
    return original.call(this, request, ...rest);
  };
  try {
    const bundle = require_(join(root, "dist/extension.cjs")) as {
      activate(context: { subscriptions: unknown[]; extensionUri: unknown }): void;
    };
    bundle.activate({ subscriptions: [], extensionUri: { scheme: "file" } });
  } finally {
    Module._load = original;
  }
  return seen;
}

/** Nodes in the generated oversize tree; enough text each to clear 50 MB comfortably. */
const NODES = 24_000;

const leaf = (id: string, text: string) => ({ id, level: 0, text, children: [] as string[] });

const tree = (nodes: ReturnType<typeof leaf>[], roots = [nodes[0]!.id]) =>
  ({ raptorTreeVersion: 1, source: "test", trees: [{ name: "t", roots, nodes }] });

/**
 * Written into `os.tmpdir()` by the test that needs it and deleted again: a 50 MB fixture
 * in the repository would cost every clone and every package what one generated string does.
 */
function hugeTree(): string {
  const filler = "lorem ipsum dolor sit amet ".repeat(85);
  const nodes = [{ id: "root", level: 1, text: "root", children: [] as string[] }];
  for (let i = 0; i < NODES; i++) {
    const id = `n${i}`;
    nodes[0]!.children.push(id);
    nodes.push({ id, level: 0, text: `${id} ${filler}`, children: [] });
  }
  return JSON.stringify(tree(nodes, ["root"]));
}

describe("the extension bundle", () => {
  const seen = activateWithStub();

  it("registers exactly the custom editors the manifest announces", () => {
    const declared = manifest.contributes.customEditors.map((e: { viewType: string }) => e.viewType);
    expect(seen.editors.sort()).toEqual(declared.sort());
  });

  it("registers exactly the commands the manifest announces", () => {
    const declared = manifest.contributes.commands.map((c: { command: string }) => c.command);
    expect(seen.commands.sort()).toEqual(declared.sort());
  });

  it("points `main` at the file that was actually built", () => {
    expect(manifest.main).toBe("dist/extension.cjs");
    expect(() => readFileSync(join(root, manifest.main))).not.toThrow();
  });

  it("ships an icon and a webview bundle at the paths the manifest and code use", () => {
    expect(() => readFileSync(join(root, manifest.icon))).not.toThrow();
    expect(() => readFileSync(join(root, "media/viewer.js"))).not.toThrow();
    expect(() => readFileSync(join(root, "media/viewer.css"))).not.toThrow();
  });

  it("pins @types/vscode to the minimum engine version, so the API cannot outrun it", () => {
    // ^1.85.0 with types from 1.134 would compile against API that 1.85 users lack.
    const engine = manifest.engines.vscode.replace(/^[^\d]*/, "");
    expect(manifest.devDependencies["@types/vscode"]).toBe(engine);
  });

  it("selects the format's own extension, not all JSON", () => {
    const patterns = manifest.contributes.customEditors.flatMap(
      (e: { selector: { filenamePattern: string }[] }) => e.selector.map((s) => s.filenamePattern),
    );
    expect(patterns).toEqual(["*.raptor-tree.json", "*.pkl", "*.pickle"]);
  });

  it("offers the pickle editor rather than claiming every pickle on the machine", () => {
    // "default" would hijack unrelated .pkl files; "option" only appears under Reopen with.
    const byType = new Map(
      manifest.contributes.customEditors.map((e: { viewType: string; priority: string }) => [e.viewType, e.priority]),
    );
    expect(byType.get("raptorTree.viewer")).toBe("default");
    expect(byType.get("raptorTree.pickle")).toBe("option");
  });

  describe("the open command", () => {
    const run = async (pick?: { fsPath: string }[]) => {
      seen.pick = pick;
      seen.executed.length = 0;
      await seen.handlers.get("raptorTree.openTree")?.();
    };

    it("routes a picked pickle to the pickle editor", async () => {
      // The palette is where a reader looks first, and it is the only way in for a save
      // like the official demo's `demo/cinderella`, which no filenamePattern can match.
      await run([{ fsPath: "/trees/cinderella" }]);
      expect(seen.executed).toEqual([["vscode.openWith", { fsPath: "/trees/cinderella" }, "raptorTree.pickle"]]);
    });

    it("routes the format's own extension to the tree editor", async () => {
      await run([{ fsPath: "/trees/classic.raptor-tree.json" }]);
      expect(seen.executed[0]?.[2]).toBe("raptorTree.viewer");
    });

    it("opens nothing when the picker is cancelled", async () => {
      await run(undefined);
      expect(seen.executed).toEqual([]);
    });
  });

  describe("the LlamaIndex command", () => {
    const fixture = (dir: string) => [{ fsPath: join(root, "test/fixtures", dir) }];
    const run = async (pick?: { fsPath: string }[]) => {
      seen.pick = pick;
      seen.panels.length = 0;
      seen.errors.length = 0;
      await seen.handlers.get("raptorTree.openLlamaIndex")?.();
    };

    it("picks a folder, because a persist directory is one", async () => {
      // A custom editor is backed by a document and cannot open a folder at all, which is
      // why this is a command with its own panel rather than another editor.
      await run(fixture("llamaindex-persist"));
      expect(seen.dialogOptions).toMatchObject({ canSelectFolders: true, canSelectFiles: false });
      expect(seen.executed.some((call) => call[0] === "vscode.openWith")).toBe(false);
    });

    it("converts the picked directory and sends it to a webview of its own", async () => {
      await run(fixture("llamaindex-persist"));
      expect(seen.panels).toHaveLength(1);
      const { panel, title } = seen.panels[0]!;
      expect(title).toBe("llamaindex-persist");
      expect(panel.webview.html).toContain('<canvas id="canvas">');
      expect(panel.webview.options).toMatchObject({ enableScripts: true });

      // Nothing is posted until the page announces itself.
      expect(panel.posted).toEqual([]);
      await panel.ready();
      expect(panel.posted).toHaveLength(1);

      const file = JSON.parse(panel.posted[0]!.text as string);
      expect(file.source).toBe("llamaindex");
      expect(file.trees[0].nodes).toHaveLength(32);
      const result = validate(file);
      expect(result.issues).toEqual([]);
      expect(result.file?.trees[0]?.roots).toHaveLength(1);
    });

    it("reports a directory without RAPTOR metadata and opens nothing", async () => {
      await run(fixture("llamaindex-plain"));
      expect(seen.panels).toEqual([]);
      expect(seen.errors[0]).toMatch(/llamaindex-plain: docstore\.json holds 6 node\(s\)/);
    });

    it("reports a directory that is not a persist directory at all", async () => {
      await run([{ fsPath: join(root, "test") }]);
      expect(seen.panels).toEqual([]);
      expect(seen.errors[0]).toMatch(/no readable docstore\.json/);
    });

    it("opens nothing when the picker is cancelled", async () => {
      await run(undefined);
      expect(seen.panels).toEqual([]);
      expect(seen.errors).toEqual([]);
    });
  });

  describe("the pickle editor", () => {
    const provider = () => seen.providers.get("raptorTree.pickle") as ReadonlyProvider;
    const fixture = (file: string) => ({ fsPath: join(root, "test/fixtures", file) });

    it("converts a pickled tree into the message the renderer already understands", async () => {
      const document = await provider().openCustomDocument(fixture("tree-proto4.pkl"));
      expect(document.error).toBeUndefined();
      const file = JSON.parse(document.text as string);
      expect(file.source).toBe("official");
      expect(file.trees).toHaveLength(1);
      expect(file.trees[0].name).toBe("tree-proto4");
      expect(file.trees[0].nodes).toHaveLength(7);

      // The webview does nothing with the text but validate and draw it, so this is the
      // part that decides whether the file opens as a graph.
      const result = validate(file);
      expect(result.issues).toEqual([]);
      expect(result.file?.trees[0]?.roots.length).toBeGreaterThan(0);
    });

    it("refuses a malicious pickle with the reader's own message and no side effects", async () => {
      const pwned = "/tmp/raptor-pwned";
      expect(existsSync(pwned)).toBe(false);

      const document = await provider().openCustomDocument(fixture("malicious.pkl"));
      expect(document.text).toBeUndefined();
      expect(document.error).toMatch(/malicious\.pkl: not a RAPTOR tree/);
      expect(seen.errors.some((message) => /malicious\.pkl: not a RAPTOR tree/.test(message))).toBe(true);
      expect(existsSync(pwned)).toBe(false);
    });

    it("shows the refusal in the editor instead of dead-ending on it", async () => {
      // Anyone pointing editorAssociations at this editor sends every pickle here, so the
      // failure needs a page of its own with the message and the way back out.
      const document = await provider().openCustomDocument(fixture("not-a-tree.pkl"));
      const panel = panelStub();
      provider().resolveCustomEditor(document, panel);

      expect(panel.webview.html).toContain("could not be read as a RAPTOR tree");
      expect(panel.webview.html).toContain("Reopen with");
      // No viewer bundle and no script tag: there is nothing to draw and nothing to run.
      expect(panel.webview.html).not.toContain("viewer.js");
      expect(panel.webview.html).not.toMatch(/<script/);
    });
  });
  describe("the tree editor", () => {
    const provider = () => seen.providers.get("raptorTree.viewer") as ReadonlyProvider;

    it("is not backed by a TextDocument, which is what the 50 MB wall was", () => {
      // VS Code refuses to load a TextDocument over 50 MB: `getDocument` returns undefined
      // and the editor dies on an assertion before any of this extension's code runs. The
      // only durable guard against that coming back is the provider's own shape.
      expect(typeof provider().openCustomDocument).toBe("function");
      expect(provider().resolveCustomTextEditor).toBeUndefined();
    });

    it("opens a tree well above 50 MB and sends it to the webview", async () => {
      const dir = mkdtempSync(join(tmpdir(), "raptor-huge-"));
      const path = join(dir, "huge.raptor-tree.json");
      try {
        writeFileSync(path, hugeTree());
        expect(statSync(path).size).toBeGreaterThan(50 * 1024 * 1024);

        const document = await provider().openCustomDocument({ fsPath: path });
        const panel = panelStub();
        provider().resolveCustomEditor(document, panel);
        await panel.ready();

        expect(panel.posted).toHaveLength(1);
        expect(panel.posted[0]!.name).toBe("huge.raptor-tree.json");
        const result = validate(JSON.parse(panel.posted[0]!.text as string));
        expect(result.issues).toEqual([]);
        expect(result.file?.trees[0]?.nodes).toHaveLength(NODES + 1);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("keeps live reload by watching the file, since there is no TextDocument to watch", async () => {
      const dir = mkdtempSync(join(tmpdir(), "raptor-reload-"));
      const path = join(dir, "live.raptor-tree.json");
      try {
        writeFileSync(path, JSON.stringify(tree([leaf("a", "first")])));
        const document = await provider().openCustomDocument({ fsPath: path });
        const panel = panelStub();
        seen.watchers.length = 0;
        provider().resolveCustomEditor(document, panel);
        await panel.ready();
        expect(panel.posted[0]!.text).toContain("first");

        writeFileSync(path, JSON.stringify(tree([leaf("a", "second")])));
        seen.watchers[0]!.changed?.();
        await new Promise((resolve) => setImmediate(resolve));
        expect(panel.posted).toHaveLength(2);
        expect(panel.posted[1]!.text).toContain("second");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});

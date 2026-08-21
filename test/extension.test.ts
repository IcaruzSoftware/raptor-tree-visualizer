import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

/** The subset of `CustomReadonlyEditorProvider` the pickle tests drive. */
interface ReadonlyProvider {
  openCustomDocument(uri: { fsPath: string }): Promise<PickleDocument>;
  resolveCustomEditor(document: PickleDocument, panel: { webview: { html: string } }): void;
}

interface PickleDocument {
  text?: string;
  error?: string;
}

/** Enough of a `WebviewPanel` for `resolveCustomEditor` to write its html into. */
function panelStub() {
  return {
    webview: {
      html: "",
      options: {},
      asWebviewUri: (uri: unknown) => uri,
      cspSource: "vscode-webview:",
      postMessage: () => Promise.resolve(true),
      onDidReceiveMessage: () => ({ dispose: () => {} }),
    },
    onDidDispose: () => ({ dispose: () => {} }),
  };
}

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
      showOpenDialog() {
        seen.dialogs++;
        return Promise.resolve(seen.pick);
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
      onDidChangeTextDocument: () => disposable,
      // The real thing reads the bytes; reading them off disk is the same contract.
      fs: { readFile: (uri: { fsPath: string }) => Promise.resolve(new Uint8Array(readFileSync(uri.fsPath))) },
    },
    Uri: { joinPath: (...parts: unknown[]) => ({ parts }) },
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

    it("routes the format's own extension to the text-backed editor", async () => {
      await run([{ fsPath: "/trees/classic.raptor-tree.json" }]);
      expect(seen.executed[0]?.[2]).toBe("raptorTree.viewer");
    });

    it("opens nothing when the picker is cancelled", async () => {
      await run(undefined);
      expect(seen.executed).toEqual([]);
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
});

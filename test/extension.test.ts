import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Loads the built extension bundle with a stub for `vscode`, which only exists inside the
 * extension host. This cannot replace opening the editor by hand, but it does catch the
 * failure that costs the most time: the manifest and the code drifting apart, so VS Code
 * announces a view type or a command that nothing implements.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

interface Registered {
  editors: string[];
  commands: string[];
  disposed: number;
}

function activateWithStub(): Registered {
  const seen: Registered = { editors: [], commands: [], disposed: 0 };
  const disposable = { dispose: () => void seen.disposed++ };

  const stub = {
    window: {
      registerCustomEditorProvider(viewType: string) {
        seen.editors.push(viewType);
        return disposable;
      },
    },
    commands: {
      registerCommand(command: string) {
        seen.commands.push(command);
        return disposable;
      },
      executeCommand: () => Promise.resolve(),
    },
    workspace: { onDidChangeTextDocument: () => disposable },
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
    expect(patterns).toEqual(["*.raptor-tree.json"]);
  });
});

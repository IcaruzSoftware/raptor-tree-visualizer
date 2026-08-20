import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { nodeLabel, stats, validate } from "../src/core/index.js";

/**
 * `docs/context.raptor-tree.json` and `CONTEXT.md` are generated from one source,
 * `scripts/context.py`. Regenerating only one of them is an easy mistake and a silent one,
 * so this checks that every heading in the tree still appears in the prose.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tree = validate(JSON.parse(readFileSync(join(root, "docs/context.raptor-tree.json"), "utf8")));
const markdown = readFileSync(join(root, "CONTEXT.md"), "utf8");

describe("the handoff document", () => {
  it("is a valid tree with no issues — it is also the format's own showcase", () => {
    expect(tree.issues).toEqual([]);
  });

  it("has summaries at every level above the leaves", () => {
    const nodes = tree.file!.trees[0]!.nodes;
    for (const node of nodes) {
      if (!node.children.length) continue;
      // Length is the wrong measure — "They are most of the bytes and none of the
      // picture." is 51 characters and says everything. What matters is that a summary
      // exists, is a sentence, and is not just the heading repeated.
      const title = node.meta?.["title"];
      expect(title, node.id).toBeTruthy();
      expect(node.text.trim(), node.id).not.toBe("");
      expect(node.text.trim(), node.id).not.toBe(title);
      expect(node.text.trim(), node.id).toMatch(/[.!?]$/);
    }
    expect(stats(tree.file!.trees[0]!)).toMatchObject({ orphans: 0, unreachable: 0, depth: 3 });
  });

  it("covers the subjects a new contributor has to be told", () => {
    // Not derivable from the code, and expensive to get wrong.
    const text = markdown.toLowerCase();
    for (const subject of [
      "no datev content",
      "includeif",
      "yagni",
      "never commit or push unasked",
      "roots are not",
      "@types/vscode",
      "postmessage",
    ]) {
      expect(text, subject).toContain(subject.toLowerCase());
    }
  });

  it("points at the roadmap, which carries what has not been done", () => {
    const roadmap = readFileSync(join(root, "ROADMAP.md"), "utf8");
    expect(markdown).toContain("ROADMAP.md");
    // The trap that would otherwise be rediscovered the hard way.
    expect(roadmap).toContain("CustomTextEditorProvider");
    expect(roadmap).toContain("CustomReadonlyEditorProvider");
  });

  it("says the same things in both forms", () => {
    for (const node of tree.file!.trees[0]!.nodes) {
      const heading = nodeLabel(node);
      expect(markdown, `missing from CONTEXT.md: ${heading}`).toContain(heading);
    }
  });
});

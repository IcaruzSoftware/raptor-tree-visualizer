import { describe, expect, it } from "vitest";

import { FORMAT_VERSION, redact, stats, validate, type RaptorFile } from "../src/core/index.js";

const file: RaptorFile = {
  raptorTreeVersion: FORMAT_VERSION,
  source: "jsonl",
  trees: [
    {
      name: "t",
      roots: ["r"],
      nodes: [
        { id: "r", level: 1, text: "Secret summary of confidential things.", children: ["a", "b"], meta: { title: "Secret", doc: "1234" } },
        { id: "a", level: 0, text: "Confidential leaf one.", children: [] },
        { id: "b", level: 0, text: "", children: [] },
      ],
    },
  ],
};

describe("redact", () => {
  const out = redact(file, { keepIds: true });
  const before = file.trees[0]!;
  const after = out.trees[0]!;

  it("keeps the structure identical", () => {
    expect(after.name).toBe(before.name);
    expect(after.roots).toEqual(before.roots);
    expect(after.nodes.map((n) => n.id)).toEqual(before.nodes.map((n) => n.id));
    expect(after.nodes.map((n) => n.level)).toEqual(before.nodes.map((n) => n.level));
    expect(after.nodes.map((n) => n.children)).toEqual(before.nodes.map((n) => n.children));
    expect(stats(after)).toEqual(stats(before));
  });

  it("leaves no original text or metadata anywhere in the output", () => {
    const serialised = JSON.stringify(out);
    for (const secret of ["Secret", "onfidential", "1234"]) {
      expect(serialised).not.toContain(secret);
    }
  });

  it("keeps text lengths, which drive layout and the panel", () => {
    expect(after.nodes.map((n) => n.text.length)).toEqual(before.nodes.map((n) => n.text.length));
  });

  it("keeps the metadata keys but not the values", () => {
    expect(Object.keys(after.nodes[0]!.meta!).sort()).toEqual(["doc", "title"]);
    expect(after.nodes[0]!.meta!["doc"]).toBe("redacted");
    expect(typeof after.nodes[0]!.meta!["title"]).toBe("string");
  });

  it("marks the source as redacted, so a shared file cannot be mistaken for real data", () => {
    expect(out.source).toBe("jsonl (redacted)");
  });

  it("reports exactly the same issues — redacting must not hide findings", () => {
    // The empty-text node stays empty, because its length is preserved. If redaction
    // silenced a warning, a shared tree would misrepresent the original.
    expect(validate(out).issues).toEqual(validate(file).issues);
    expect(validate(out).valid).toBe(true);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(redact(file))).toBe(JSON.stringify(redact(file)));
    expect(JSON.stringify(redact(file, { seed: 2 }))).not.toBe(JSON.stringify(redact(file, { seed: 1 })));
  });

  it("replaces ids by default, because ids often name source documents", () => {
    const anonymous = redact(file);
    const tree = anonymous.trees[0]!;
    expect(tree.nodes.map((n) => n.id)).toEqual(["t0n0", "t0n1", "t0n2"]);
    expect(tree.roots).toEqual(["t0n0"]);
    expect(tree.nodes[0]!.children).toEqual(["t0n1", "t0n2"]);
    expect(tree.name).toBe("tree-0");
    // renaming must not break the shape
    expect(stats(tree)).toEqual(stats(file.trees[0]!));
    expect(validate(anonymous).valid).toBe(true);
  });
});

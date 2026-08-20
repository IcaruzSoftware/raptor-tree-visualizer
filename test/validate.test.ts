import { describe, expect, it } from "vitest";

import { FORMAT_VERSION, deriveRoots, formatIssues, validate, type IssueCode, type TreeNode } from "../src/core/index.js";

const node = (id: string, level: number, children: string[] = [], text = "text"): TreeNode => ({ id, level, text, children });

/** r(2) -> a(1) -> a1(0), a2(0);  r -> b(1) -> b1(0) */
const healthy = (): TreeNode[] => [
  node("r", 2, ["a", "b"]),
  node("a", 1, ["a1", "a2"]),
  node("b", 1, ["b1"]),
  node("a1", 0),
  node("a2", 0),
  node("b1", 0),
];

const file = (nodes: TreeNode[], roots?: string[]) => ({
  raptorTreeVersion: FORMAT_VERSION,
  source: "test",
  trees: [{ name: "t", roots: roots ?? deriveRoots(nodes), nodes }],
});

const codes = (data: unknown): IssueCode[] => validate(data).issues.map((i) => i.code);

describe("valid trees", () => {
  it("accepts a healthy tree with no issues at all", () => {
    const result = validate(file(healthy()));
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.file?.trees[0]?.nodes).toHaveLength(6);
  });

  it("accepts several roots, which RAPTOR produces routinely", () => {
    const result = validate(file([node("r1", 1, ["a"]), node("r2", 1, ["b"]), node("a", 0), node("b", 0)]));
    expect(result.issues).toEqual([]);
  });

  it("accepts a single node", () => {
    expect(validate(file([node("only", 0)])).issues).toEqual([]);
  });

  it("passes meta through untouched", () => {
    const result = validate(file([{ id: "r", level: 0, text: "x", children: [], meta: { title: "T" } }]));
    expect(result.file?.trees[0]?.nodes[0]?.meta).toEqual({ title: "T" });
  });
});

describe("errors", () => {
  it("catches a cycle instead of hanging the layout", () => {
    const result = validate(file([node("a", 3, ["b"]), node("b", 2, ["c"]), node("c", 1, ["a"])], ["a"]));
    expect(result.valid).toBe(false);
    expect(result.issues[0]?.code).toBe("cycle");
    expect(result.issues[0]?.subjects).toEqual(expect.arrayContaining(["a", "b", "c"]));
  });

  it("catches a cycle that does not involve a root", () => {
    expect(codes(file([node("r", 2, ["x"]), node("x", 1, ["y"]), node("y", 1, ["x"])], ["r"]))).toContain("cycle");
  });

  it("rejects a wrong version and names the expected one", () => {
    const result = validate({ raptorTreeVersion: 99, source: "t", trees: [] });
    expect(result.issues[0]?.message).toContain(String(FORMAT_VERSION));
  });

  it("rejects empty input", () => {
    expect(codes({ raptorTreeVersion: FORMAT_VERSION, source: "t", trees: [] })).toContain("no-trees");
    expect(codes({ raptorTreeVersion: FORMAT_VERSION, source: "t", trees: [{ name: "t", roots: [], nodes: [] }] })).toContain("malformed");
    expect(codes("nope")).toContain("malformed");
    expect(codes(null)).toContain("malformed");
    expect(codes([])).toContain("malformed");
  });

  it("rejects duplicate ids and duplicate tree names", () => {
    expect(codes(file([node("x", 1), node("x", 0)], ["x"]))).toContain("duplicate-id");
    const twice = { raptorTreeVersion: FORMAT_VERSION, source: "t", trees: [
      { name: "same", roots: ["a"], nodes: [node("a", 0)] },
      { name: "same", roots: ["b"], nodes: [node("b", 0)] },
    ] };
    expect(codes(twice)).toContain("duplicate-tree");
  });

  it("rejects missing, empty and unknown roots", () => {
    expect(codes({ raptorTreeVersion: FORMAT_VERSION, source: "t", trees: [{ name: "t", nodes: [node("a", 0)] }] })).toContain("no-roots");
    expect(codes(file([node("a", 0)], []))).toContain("no-roots");
    expect(codes(file([node("a", 0)], ["nope"]))).toContain("no-roots");
  });

  it("names the offending node when a field is wrong", () => {
    const result = validate(file([{ id: "a", level: -1, text: "x", children: [] } as TreeNode], ["a"]));
    expect(result.issues[0]?.message).toContain("nodes[0]");
    expect(result.issues[0]?.message).toContain("level");
  });
});

describe("warnings keep the tree usable", () => {
  it("reports an orphan without invalidating the file", () => {
    // The real case: 17 of 3,558 leaves in a production tree have no parent.
    const result = validate(file([...healthy(), node("stray", 0)], ["r"]));
    expect(result.valid).toBe(true);
    const orphan = result.issues.find((i) => i.code === "orphan");
    expect(orphan?.severity).toBe("warning");
    expect(orphan?.subjects).toEqual(["stray"]);
  });

  it("reports each remaining oddity as a warning", () => {
    const cases: [TreeNode[], IssueCode, string[]][] = [
      [[node("r", 1, ["a", "missing"]), node("a", 0)], "unknown-child", ["r -> missing"]],
      [[node("r", 3, ["deep"]), node("deep", 0)], "level-jump", ["r (3) -> deep (0)"]],
      [[node("r", 2, ["a", "b"]), node("a", 1, ["s"]), node("b", 1, ["s"]), node("s", 0)], "multiple-parents", ["s"]],
      [[node("r", 1, ["a"]), node("a", 0, [], "  ")], "empty-text", ["a"]],
      [[node("r", 1, ["r", "a"]), node("a", 0)], "unknown-child", ["r -> r"]],
    ];
    for (const [nodes, code, subjects] of cases) {
      const result = validate(file(nodes, ["r"]));
      expect(result.valid, code).toBe(true);
      expect(result.issues.find((i) => i.code === code)?.subjects, code).toEqual(subjects);
    }
  });

  it("does not treat a self-reference as a cycle", () => {
    expect(codes(file([node("r", 1, ["r", "a"]), node("a", 0)], ["r"]))).not.toContain("cycle");
  });
});

describe("deriveRoots", () => {
  it("returns the nodes at the highest level, not every parentless node", () => {
    // An orphaned leaf must not become a root, or the orphan warning disappears.
    const nodes = [node("r1", 2, ["a"]), node("r2", 2), node("a", 1), node("stray", 0)];
    expect(deriveRoots(nodes)).toEqual(["r1", "r2"]);
  });

  it("handles an empty list", () => {
    expect(deriveRoots([])).toEqual([]);
  });
});

describe("formatIssues", () => {
  const many = () => validate(file([...Array.from({ length: 50 }, (_, i) => node(`s${i}`, 0)), node("r", 1)], ["r"]));

  it("lists every subject by default — the ids are the actionable part", () => {
    const text = formatIssues(many().issues);
    expect(text).toContain("warning:");
    expect(text).toContain("s49");
    expect(text).not.toContain("total)");
  });

  it("truncates and says how many there were when a limit is given", () => {
    const text = formatIssues(many().issues, 20);
    expect(text).toContain("(50 total)");
    expect(text).not.toContain("s49");
  });
});

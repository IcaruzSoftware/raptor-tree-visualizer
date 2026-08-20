import { describe, expect, it } from "vitest";

import { ParseError, defaultFields, parseFieldFlags, parseJsonl } from "../src/adapters/jsonl.js";

const lines = (...objects: unknown[]) => objects.map((o) => JSON.stringify(o)).join("\n");

describe("parseJsonl", () => {
  it("reads one node per line and skips blank lines", () => {
    const text = `${lines({ id: "a", level: 1, text: "A", children: ["b"] })}\n\n${lines({ id: "b", level: 0, text: "B", children: [] })}\n`;
    expect(parseJsonl(text)).toEqual([
      { id: "a", level: 1, text: "A", children: ["b"] },
      { id: "b", level: 0, text: "B", children: [] },
    ]);
  });

  it("remaps field names", () => {
    const text = lines({ id: "a", depth: 2, body: "A", kids: ["b"] });
    const nodes = parseJsonl(text, { id: "id", level: "depth", text: "body", children: "kids" });
    expect(nodes[0]).toEqual({ id: "a", level: 2, text: "A", children: ["b"] });
  });

  it("moves unmapped fields into meta, sorted, dropping empty values", () => {
    const text = lines({ id: "a", level: 0, text: "A", children: [], title: "T", doc: null, updated: "", tags: [], score: 0.5 });
    expect(parseJsonl(text)[0]?.meta).toEqual({ score: 0.5, title: "T" });
  });

  it("omits meta entirely when there is nothing to put in it", () => {
    expect(parseJsonl(lines({ id: "a", level: 0, text: "A", children: [] }))[0]).not.toHaveProperty("meta");
  });

  it("treats missing text and children as empty", () => {
    expect(parseJsonl(lines({ id: "a", level: 0 }))[0]).toEqual({ id: "a", level: 0, text: "", children: [] });
  });

  it("reports the line number and the fields it did find", () => {
    expect(() => parseJsonl(`${lines({ id: "a", level: 0 })}\n{oops`)).toThrow(/line 2/);
    expect(() => parseJsonl(lines({ ident: "a", level: 0 }))).toThrow(/ident, level/);
  });

  it("rejects bad field values", () => {
    expect(() => parseJsonl(lines({ id: "", level: 0 }))).toThrow(ParseError);
    expect(() => parseJsonl(lines({ id: "a", level: -1 }))).toThrow(/level/);
    expect(() => parseJsonl(lines({ id: "a", level: 1.5 }))).toThrow(/level/);
    expect(() => parseJsonl(lines({ id: "a", level: true }))).toThrow(/level/);
    expect(() => parseJsonl(lines({ id: "a", level: 0, children: [1] }))).toThrow(/children/);
    expect(() => parseJsonl(lines([1, 2]))).toThrow(/JSON object/);
    expect(() => parseJsonl("   ")).toThrow(/no nodes/);
  });
});

describe("parseFieldFlags", () => {
  it("overrides only what is given", () => {
    expect(parseFieldFlags(["level=depth"])).toEqual({ ...defaultFields, level: "depth" });
  });

  it("rejects unknown names and malformed pairs", () => {
    expect(() => parseFieldFlags(["nope=x"])).toThrow(/unknown field/);
    expect(() => parseFieldFlags(["level"])).toThrow(/name=source/);
  });
});

import { describe, expect, it } from "vitest";

import { findMatches, lower, occurrences, snippet, type Tree, type TreeNode } from "../src/core/index.js";

const node = (id: string, text: string, title?: string): TreeNode => ({
  id,
  level: 0,
  text,
  children: [],
  ...(title === undefined ? {} : { meta: { title } }),
});

const tree = (nodes: TreeNode[]): Tree => ({ name: "t", roots: [nodes[0]!.id], nodes });

describe("findMatches", () => {
  const sample = tree([
    node("a", "A strawberry is not a berry. Each strawberry carries its seeds outside.", "Strawberry facts"),
    node("b", "Raspberries are aggregate fruits too.", "Other fruit"),
    node("c", "", "strawberry in the title only"),
  ]);

  it("reports every occurrence, not just every node", () => {
    const found = findMatches(sample, "strawberry");
    expect(found.total).toBe(4); // twice in a's text, once in a's title, once in c's title
    expect(found.matches).toHaveLength(4);
    expect([...found.nodes].sort()).toEqual(["a", "c"]);
  });

  it("records which field and where", () => {
    const inText = findMatches(sample, "strawberry").matches.filter((m) => m.field === "text");
    expect(inText).toHaveLength(2);
    expect(inText[0]!.nodeId).toBe("a");
    expect(sample.nodes[0]!.text.slice(inText[0]!.start, inText[0]!.start + inText[0]!.length)).toBe("strawberry");
  });

  it("ignores case", () => {
    expect(findMatches(sample, "STRAWBERRY").total).toBe(4);
  });

  it("refuses a query shorter than two characters", () => {
    expect(findMatches(sample, "s").total).toBe(0);
    expect(findMatches(sample, " ").total).toBe(0);
    expect(findMatches(sample, "").total).toBe(0);
  });

  it("finds nothing when there is nothing", () => {
    expect(findMatches(sample, "kiwi")).toMatchObject({ total: 0, matches: [] });
  });

  it("caps the returned list but still counts the rest", () => {
    const many = tree([node("a", "ab ".repeat(50))]);
    const found = findMatches(many, "ab", 10);
    expect(found.matches).toHaveLength(10);
    expect(found.total).toBe(50);
  });

  it("does not find overlapping occurrences twice", () => {
    // "aaaa" contains "aa" twice without overlap, not three times
    expect(findMatches(tree([node("a", "aaaa")]), "aa").total).toBe(2);
  });

  it("accepts a prebuilt cache and gives the same answer", () => {
    const cache = lower(sample);
    expect(findMatches(sample, "strawberry", 500, cache)).toEqual(findMatches(sample, "strawberry"));
  });
});

describe("snippet", () => {
  const text = "Botanically a strawberry is therefore not a berry, and each of the roughly 200 achenes is a separate fruit.";
  const start = text.indexOf("strawberry");

  it("puts a few words either side of the hit", () => {
    const s = snippet(text, start, "strawberry".length);
    expect(s.hit).toBe("strawberry");
    expect(s.before).toBe("Botanically a ");
    expect(s.after).toBe(" is therefore not");
  });

  it("marks where it cut the source", () => {
    const s = snippet(text, start, "strawberry".length);
    expect(s.truncatedStart).toBe(false); // only two words precede the hit
    expect(s.truncatedEnd).toBe(true);
  });

  it("collapses newlines and runs of spaces", () => {
    const messy = "one\n\n  two   three TARGET four\tfive";
    const s = snippet(messy, messy.indexOf("TARGET"), 6);
    expect(s.before).toBe("one two three ");
    expect(s.after).toBe(" four five");
  });

  it("copes with a hit at either end", () => {
    expect(snippet("TARGET trailing words here", 0, 6)).toMatchObject({ before: "", truncatedStart: false });
    expect(snippet("leading words TARGET", 14, 6)).toMatchObject({ after: "", truncatedEnd: false });
  });

  it("returns the hit exactly as it appears, preserving case", () => {
    expect(snippet("A Strawberry here", 2, 10).hit).toBe("Strawberry");
  });
});

describe("occurrences", () => {
  it("finds every non-overlapping position", () => {
    expect(occurrences("ab ab ab", "ab")).toEqual([0, 3, 6]);
    expect(occurrences("aaaa", "aa")).toEqual([0, 2]);
  });

  it("returns nothing for a query below the minimum", () => {
    expect(occurrences("aaa", "a")).toEqual([]);
    expect(occurrences("aaa", "")).toEqual([]);
  });

  it("is exact — the caller lower-cases both sides", () => {
    expect(occurrences("Strawberry", "straw")).toEqual([]);
    expect(occurrences("strawberry", "straw")).toEqual([0]);
  });

  it("is what findMatches counts, so the two never disagree", () => {
    const t = tree([node("a", "berry berry berry")]);
    expect(findMatches(t, "berry").total).toBe(occurrences("berry berry berry", "berry").length);
  });
});

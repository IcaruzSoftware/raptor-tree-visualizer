import type { TreeNode } from "../core/types.js";

/**
 * One JSON object per line, one node per object — the shape most RAPTOR pipelines end up
 * dumping. Field names differ from project to project, so they are configurable; the
 * defaults match this format's own names.
 */
export interface Fields {
  id: string;
  level: string;
  text: string;
  children: string;
  /** Optional short label. Falls back to the start of `text` when absent. */
  title: string;
}

export const defaultFields: Fields = {
  id: "id",
  level: "level",
  text: "text",
  children: "children",
  title: "title",
};

export class ParseError extends Error {}

export function parseJsonl(text: string, fields: Fields = defaultFields): TreeNode[] {
  const nodes: TreeNode[] = [];
  const core = new Set(Object.values(fields));

  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const at = `line ${index + 1}`;

    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch (cause) {
      throw new ParseError(`${at}: invalid JSON (${(cause as Error).message})`);
    }
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new ParseError(`${at}: expected a JSON object`);
    }
    const record = entry as Record<string, unknown>;

    const id = record[fields.id];
    const level = record[fields.level];
    const text_ = record[fields.text] ?? "";
    const children = record[fields.children] ?? [];
    const title = record[fields.title];

    if (typeof id !== "string" || !id) {
      throw new ParseError(`${at}: "${fields.id}" must be a non-empty string. Fields present: ${Object.keys(record).join(", ")}`);
    }
    if (!Number.isInteger(level) || (level as number) < 0) {
      throw new ParseError(`${at}: "${fields.level}" must be an integer >= 0, got ${JSON.stringify(level)}`);
    }
    if (typeof text_ !== "string") throw new ParseError(`${at}: "${fields.text}" must be a string`);
    if (!Array.isArray(children) || children.some((c) => typeof c !== "string")) {
      throw new ParseError(`${at}: "${fields.children}" must be an array of strings`);
    }

    // Everything not mapped becomes meta. Empty values are dropped: on tens of thousands
    // of nodes, nulls and empty strings are a measurable part of the file.
    // `title` is normalised into meta under that name, whatever it was called in the
    // source, so the viewer has one key to look for.
    const meta: Record<string, unknown> = {};
    if (typeof title === "string" && title.trim()) meta.title = title.trim();
    for (const key of Object.keys(record).sort()) {
      const value = record[key];
      if (core.has(key) || value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
      meta[key] = value;
    }

    nodes.push({ id, level: level as number, text: text_, children: children as string[], ...(Object.keys(meta).length && { meta }) });
  }

  if (!nodes.length) throw new ParseError("no nodes found");
  return nodes;
}

/** Parse `--field level=depth` into a partial override of the defaults. */
export function parseFieldFlags(flags: string[]): Fields {
  const fields = { ...defaultFields };
  for (const flag of flags) {
    const [key, value] = flag.split("=", 2);
    if (!key || !value) throw new ParseError(`--field expects name=source, got "${flag}"`);
    if (!(key in fields)) {
      throw new ParseError(`unknown field "${key}"; expected one of ${Object.keys(fields).join(", ")}`);
    }
    fields[key as keyof Fields] = value;
  }
  return fields;
}

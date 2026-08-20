import { TreeIndex } from "./graph.js";
import { FORMAT_VERSION, type RaptorFile, type TreeNode } from "./types.js";

/**
 * Two severities, and the distinction is the point.
 *
 * This tool exists to make flaws in a RAPTOR tree visible, so refusing to render at the
 * first inconsistency would defeat it — the odd tree is exactly the one you want to see.
 * `error` therefore means "cannot be drawn at all" (a cycle would loop forever);
 * everything else is a `warning` that is reported but blocks nothing.
 */
export type Severity = "error" | "warning";

export type IssueCode =
  | "malformed"
  | "version"
  | "no-trees"
  | "duplicate-tree"
  | "bad-node"
  | "duplicate-id"
  | "no-roots"
  | "cycle"
  | "unknown-child"
  | "orphan"
  | "multiple-parents"
  | "empty-text"
  | "level-jump";

export interface Issue {
  severity: Severity;
  code: IssueCode;
  message: string;
  /** Node ids, edges or names the issue is about. */
  subjects?: string[];
}

export interface Result {
  /** No `error` issues. Warnings do not make a file invalid. */
  valid: boolean;
  issues: Issue[];
  /** Only set when valid. */
  file?: RaptorFile;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const issue = (severity: Severity) =>
  (code: IssueCode, message: string, subjects?: string[]): Issue => ({
    severity,
    code,
    message,
    ...(subjects && { subjects }),
  });

const error = issue("error");
const warn = issue("warning");

export function validate(data: unknown): Result {
  if (!isObject(data)) {
    return {
      valid: false,
      issues: [error("malformed", "Not a JSON object. Expected { raptorTreeVersion, source, trees }.")],
    };
  }

  const issues: Issue[] = [];
  if (data.raptorTreeVersion !== FORMAT_VERSION) {
    issues.push(error("version", `Unsupported raptorTreeVersion ${JSON.stringify(data.raptorTreeVersion)}; expected ${FORMAT_VERSION}.`));
  }
  if (!Array.isArray(data.trees) || data.trees.length === 0) {
    issues.push(error("no-trees", "`trees` must be a non-empty array."));
  } else {
    const names = new Set<string>();
    for (const [i, tree] of data.trees.entries()) issues.push(...checkTree(tree, `trees[${i}]`, names));
  }

  const valid = !issues.some((i) => i.severity === "error");
  return valid ? { valid, issues, file: data as unknown as RaptorFile } : { valid, issues };
}

/** Returns everything wrong with one tree. Stops early where later checks would be moot. */
function checkTree(raw: unknown, at: string, names: Set<string>): Issue[] {
  if (!isObject(raw)) return [error("malformed", `${at} is not an object.`)];

  const issues: Issue[] = [];
  /** Record a final problem and stop: later checks would only add noise. */
  const stop = (last: Issue) => {
    issues.push(last);
    return issues;
  };

  const name = raw.name;
  if (typeof name !== "string" || !name) {
    issues.push(error("malformed", `${at}.name must be a non-empty string.`));
  } else if (names.has(name)) {
    issues.push(error("duplicate-tree", `Two trees are named "${name}"; names must be unique.`));
  } else {
    names.add(name);
  }

  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    return stop(error("malformed", `${at}.nodes must be a non-empty array.`));
  }

  const nodes = new Map<string, TreeNode>();
  for (const [i, entry] of raw.nodes.entries()) {
    const node = readNode(entry, `${at}.nodes[${i}]`);
    if ("problem" in node) return stop(node.problem);
    if (nodes.has(node.id)) return stop(error("duplicate-id", `Duplicate node id "${node.id}".`));
    nodes.set(node.id, node);
  }

  const index = new TreeIndex([...nodes.values()]);

  // Before anything else: a cycle makes depth and reachability meaningless, and would
  // hang the radial layout.
  const cycle = findCycle(index);
  if (cycle) {
    return stop(
      error(
        "cycle",
        `Cycle: a node reaches itself through its children, so the tree cannot be drawn (${cycle.join(" -> ")}).`,
        cycle,
      ),
    );
  }

  if (!Array.isArray(raw.roots) || raw.roots.some((r) => typeof r !== "string")) {
    return stop(error("no-roots", `${at}.roots must be an array of node ids. Use deriveRoots() to compute them.`));
  }
  const roots = raw.roots as string[];
  if (roots.length === 0) {
    return stop(error("no-roots", `${at}.roots is empty; at least one root is required.`));
  }
  const missing = roots.filter((r) => !nodes.has(r));
  if (missing.length) issues.push(error("no-roots", `${missing.length} root id(s) do not exist.`, missing));

  issues.push(...oddities(index, roots));
  return issues;
}

function readNode(raw: unknown, at: string): TreeNode | { problem: Issue } {
  const bad = (why: string) => ({ problem: error("bad-node", `${at}: ${why}`) });
  if (!isObject(raw)) return { problem: error("bad-node", `${at} is not an object.`) };

  const { id, level, text, children, meta } = raw;
  if (typeof id !== "string" || !id) return bad("`id` must be a non-empty string.");
  if (!Number.isInteger(level) || (level as number) < 0) {
    return bad(`\`level\` must be an integer >= 0 (0 = leaf), got ${JSON.stringify(level)}.`);
  }
  if (typeof text !== "string") return bad("`text` must be a string.");
  if (!Array.isArray(children) || children.some((c) => typeof c !== "string")) {
    return bad("`children` must be an array of strings (empty for leaves).");
  }
  if (meta !== undefined && !isObject(meta)) return bad("`meta` must be an object.");

  return { id, level: level as number, text, children: children as string[], ...(meta && { meta }) };
}

/** Iterative DFS with three-colour marking — recursion would blow the stack on the very cycles it looks for. */
function findCycle(index: TreeIndex): string[] | undefined {
  const GREY = 1, BLACK = 2;
  const colour = new Map<string, number>();

  for (const start of index.byId.keys()) {
    if (colour.get(start) === BLACK) continue;
    const path = [start];
    const stack = [{ id: start, next: 0 }];
    colour.set(start, GREY);

    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const children = index.childrenOf(top.id);
      if (top.next >= children.length) {
        colour.set(top.id, BLACK);
        stack.pop();
        path.pop();
        continue;
      }
      const child = children[top.next++]!;
      const seen = colour.get(child);
      if (seen === GREY) return [...path.slice(path.indexOf(child)), child];
      if (seen === BLACK) continue;
      colour.set(child, GREY);
      path.push(child);
      stack.push({ id: child, next: 0 });
    }
  }
  return undefined;
}

/** Everything that makes a tree suspicious without making it undrawable. */
function oddities(index: TreeIndex, roots: string[]): Issue[] {
  const levelJumps: string[] = [];
  const emptyText: string[] = [];
  for (const node of index.byId.values()) {
    if (!node.text.trim()) emptyText.push(node.id);
    for (const child of index.childrenOf(node.id)) {
      const level = index.byId.get(child)!.level;
      if (level !== node.level - 1) levelJumps.push(`${node.id} (${node.level}) -> ${child} (${level})`);
    }
  }

  const report: [IssueCode, string[], string][] = [
    ["unknown-child", index.dangling, "edge(s) point at a node that does not exist; they are skipped when drawing"],
    ["orphan", index.orphans(roots), "node(s) have no parent and are not roots — they hang off nothing and would be invisible"],
    ["multiple-parents", index.shared(), "node(s) have more than one parent, so this is a graph rather than a tree"],
    ["empty-text", emptyText, "node(s) have no text; on a summary that means generation failed"],
    ["level-jump", levelJumps, "edge(s) skip a level, so they span more than one ring in the radial layout"],
  ];
  return report
    .filter(([, subjects]) => subjects.length)
    .map(([code, subjects, explanation]) => warn(code, `${subjects.length} ${explanation}.`, subjects));
}

/**
 * Roots are the nodes at the highest level.
 *
 * Deliberately not "nodes without a parent": in a real tree of 3,908 nodes that returns
 * 19 — the 2 actual roots plus 17 orphaned leaves. Declaring those 17 as roots would
 * silence the `orphan` warning and drop 17 lone leaves into the centre of the layout.
 */
export function deriveRoots(nodes: TreeNode[]): string[] {
  if (!nodes.length) return [];
  const top = Math.max(...nodes.map((n) => n.level));
  return nodes.filter((n) => n.level === top).map((n) => n.id);
}

/**
 * One line per issue, plus the ids it concerns.
 *
 * Lists every subject by default. A truncated list of node ids is worse than a long one:
 * the ids are the actionable part, and "and 40 more" cannot be looked up. `limit` exists
 * for the terminal, where scrollback is the constraint.
 */
export function formatIssues(issues: Issue[], limit = Infinity): string {
  return issues
    .map((i) => {
      const subjects = i.subjects?.length
        ? `\n  ${i.subjects.slice(0, limit).join(", ")}${i.subjects.length > limit ? `, ... (${i.subjects.length} total)` : ""}`
        : "";
      return `${i.severity}: ${i.message}${subjects}`;
    })
    .join("\n");
}

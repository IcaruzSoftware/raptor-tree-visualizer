export { FORMAT_VERSION } from "./types.js";
export type { RaptorFile, Tree, TreeNode } from "./types.js";

export { TreeIndex, indexOf, nodeLabel } from "./graph.js";

export { deriveRoots, formatIssues, validate } from "./validate.js";
export type { Issue, IssueCode, Result, Severity } from "./validate.js";

export { MIN_QUERY, findMatches, lower, occurrences, snippet } from "./search.js";
export type { Lowered, Match, Results, Snippet } from "./search.js";

export { redact } from "./redact.js";
export type { RedactOptions } from "./redact.js";

export { stats } from "./stats.js";
export type { Stats } from "./stats.js";

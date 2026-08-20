import {
  MIN_QUERY, findMatches, formatIssues, lower, nodeLabel, occurrences, snippet, stats, validate,
  type Issue, type Lowered, type Match, type Tree,
} from "../core/index.js";
import { Camera } from "./camera.js";
import { draw, pick, pickLabel, type LabelBox } from "./canvas.js";
import { layout, pathToRoot, type Layout, type Placed } from "./layout.js";

const el = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing element #${id}`);
  return found as T;
};

const canvas = el<HTMLCanvasElement>("canvas");
const ctx = context2d(canvas);

function context2d(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = target.getContext("2d");
  if (!found) throw new Error("canvas 2d context unavailable");
  return found;
}

const camera = new Camera(canvas.width, canvas.height);

const state: {
  trees: Tree[];
  tree?: Tree;
  layout?: Layout;
  /** Lower-cased haystacks for the current tree, so searching does not rebuild them. */
  lowered?: Lowered;
  selected?: string;
  path: Set<string>;
  /** Nodes containing a hit — what the graph colours. */
  matches: Set<string>;
  /** Individual occurrences, listed in the results column. */
  hits: Match[];
  hitTotal: number;
  /** The live query, lower-cased. Highlighting works from this, not from `hits`. */
  needle: string;
  /** Index into `hits` of the one the reader jumped to. */
  current?: number;
  hovered?: string;
  dirty: boolean;
} = { trees: [], path: new Set(), matches: new Set(), hits: [], hitTotal: 0, needle: "", dirty: true };

// --- loading -----------------------------------------------------------------

/** Shown when the page is opened without `?file=`, so it never starts as a blank canvas. */
const EXAMPLE = "examples/strawberry.raptor-tree.json";

function open(name: string, text: string, isExample = false): void {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    setStatus(`${name} is not valid JSON: ${(cause as Error).message}`, "error");
    return;
  }

  const result = validate(data);
  if (!result.file) {
    setStatus(`Cannot open ${name}.`, "error");
    setIssues(result.issues);
    return;
  }

  state.trees = result.file.trees;
  const select = el<HTMLSelectElement>("tree");
  select.innerHTML = "";
  for (const [index, tree] of state.trees.entries()) {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${tree.name} (${tree.nodes.length} nodes)`;
    select.append(option);
  }
  select.hidden = state.trees.length < 2;

  showTree(0, result.issues, isExample);
  el<HTMLElement>("drop").hidden = true;
}

async function loadFile(file: File): Promise<void> {
  setStatus(`Reading ${file.name} …`);
  open(file.name, await file.text());
}

/** `?file=path` loads over HTTP — handy for deep links and for driving the page in tests. */
async function loadUrl(url: string, isExample = false): Promise<void> {
  setStatus(`Fetching ${url} …`);
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    open(url, await response.text(), isExample);
  } catch (cause) {
    setStatus(`Cannot fetch ${url}: ${(cause as Error).message}`, "error");
  }
}

function showTree(index: number, issues: Issue[] = [], isExample = false): void {
  const tree = state.trees[index];
  if (!tree) return;

  const started = performance.now();
  state.tree = tree;
  state.layout = layout(tree);
  state.lowered = lower(tree);
  state.selected = undefined;
  state.path.clear();
  el<HTMLInputElement>("search").value = "";
  search("");
  el<HTMLElement>("detail").innerHTML = "<p class=hint>Click a node.</p>";

  fitToView();
  const took = Math.round(performance.now() - started);

  const s = stats(tree);
  const summary = [
    isExample ? "Example tree — drop your own *.raptor-tree.json anywhere to replace it." : "",
    `${tree.name}: ${s.nodes} nodes, ${plural(s.roots, "root", "roots")}, ${s.leaves} leaves, depth ${s.depth}`,
    s.orphans ? `${s.orphans} orphaned, unreachable from any root` : "",
    `layout ${took} ms`,
  ].filter(Boolean).join(" · ");

  const warnings = issues.filter((i) => i.severity === "warning");
  setStatus(summary, warnings.length ? "warn" : "ok");
  setIssues(warnings);
}

/** Pixels of separation below which neighbouring leaves stop being distinguishable. */
const LEGIBLE_GAP = 4;

function fitToView(): void {
  if (!state.layout) return;
  const { ring, extent, leafGap } = state.layout;

  // Fit the whole tree when that still leaves the leaves apart; otherwise start about two
  // rings tall, on the root. A large tree fitted to its extent is an unreadable ring, and
  // a small tree zoomed to two rings is cropped for no reason.
  const whole = canvas.clientHeight / (2.2 * extent);
  const twoRings = canvas.clientHeight / (2.5 * ring);
  camera.centerOn(0, 0, leafGap * whole >= LEGIBLE_GAP ? whole : twoRings);
  state.dirty = true;
}

// --- interaction -------------------------------------------------------------

function select(id: string | undefined): void {
  state.selected = id;
  state.path = new Set(id && state.layout ? pathToRoot(state.layout, id) : []);
  renderDetail(id);
  state.dirty = true;
}

function renderDetail(id: string | undefined): void {
  const detail = el<HTMLElement>("detail");
  const placed = id && state.layout ? state.layout.byId.get(id) : undefined;
  if (!placed) {
    detail.innerHTML = "<p class=hint>Click a node.</p>";
    return;
  }

  // Ancestors only, root first and indented: the selected node is the heading right below,
  // so repeating it as the last step said the same thing twice.
  const ancestors = [...state.path].reverse().slice(0, -1);
  const path = ancestors.map((step, depth) => {
    const node = state.layout!.byId.get(step);
    return `<li style="padding-left:${depth * 12}px"><button data-goto="${escape(step)}">${
      escape(node ? nodeLabel(node.node) : step)
    }</button></li>`;
  });

  // `title` is the heading already — repeating it in the table is noise.
  const meta = Object.entries(placed.node.meta ?? {})
    .filter(([key]) => key !== "title")
    .map(([key, value]) => `<tr><th>${escape(key)}</th><td>${escape(format(value))}</td></tr>`);

  detail.innerHTML = [
    ancestors.length ? `<h3>Path from root</h3><ol class=path>${path.join("")}</ol>` : "",
    `<h2>${marked(nodeLabel(placed.node), "title", placed.node.id)}</h2>`,
    `<p class=facts>${facts(placed).join(" · ")}</p>`,
    meta.length ? `<h3>Metadata</h3><table>${meta.join("")}</table>` : "",
    `<h3>Text</h3><pre>${marked(placed.node.text, "text", placed.node.id)}</pre>`,
    `<p class=hint>id <code>${escape(placed.node.id)}</code></p>`,
  ].join("");
}

function facts(placed: Placed): string[] {
  const children = placed.node.children.length;
  // "level 0" on its own told the reader nothing; "leaf" is the word for it.
  const parts = [children ? `level ${placed.node.level}` : `leaf (level ${placed.node.level})`];
  if (children) parts.push(plural(children, "child", "children"), `${placed.leaves} leaves below`);
  if (placed.detached) parts.push("<b class=bad>unreachable from any root</b>");
  return parts;
}

/**
 * Escapes `source` and wraps every hit in it with `<mark>`, the one the reader jumped to
 * with `<mark class=current>`.
 *
 * Offsets refer to the raw string, so the slicing happens first and each piece is escaped
 * separately — escaping the whole thing first would shift every offset.
 */
function marked(source: string, field: Match["field"], nodeId: string): string {
  // Searched here rather than filtered out of `state.hits`: that list is capped for the
  // results column, and a node with fifty occurrences must still have all fifty marked.
  const starts = occurrences(source.toLowerCase(), state.needle);
  if (!starts.length) return escape(source);

  const current = state.current === undefined ? undefined : state.hits[state.current];
  const currentStart =
    current && current.nodeId === nodeId && current.field === field ? current.start : -1;

  const out: string[] = [];
  let at = 0;
  for (const start of starts) {
    out.push(escape(source.slice(at, start)));
    at = start + state.needle.length;
    const isCurrent = start === currentStart;
    out.push(`<mark${isCurrent ? " class=current" : ""}>${escape(source.slice(start, at))}</mark>`);
  }
  out.push(escape(source.slice(at)));
  return out.join("");
}

function search(query: string): void {
  state.needle = query.trim().toLowerCase();
  const results = state.tree ? findMatches(state.tree, query, HIT_LIMIT, state.lowered) : undefined;
  state.matches = results?.nodes ?? new Set();
  state.hits = results?.matches ?? [];
  state.hitTotal = results?.total ?? 0;
  state.current = undefined;

  const active = query.trim().length >= MIN_QUERY;
  document.body.classList.toggle("searching", active);
  el<HTMLElement>("hits").textContent = active ? `${state.hitTotal} hits` : "";
  renderResults();
  if (state.selected) renderDetail(state.selected); // re-highlight the open node
  state.dirty = true;
}

/** Enough to scan, few enough to build as DOM on every keystroke. */
const HIT_LIMIT = 200;

function renderResults(): void {
  const box = el<HTMLElement>("results");
  if (!state.hits.length) {
    box.innerHTML = state.hitTotal === 0 && state.matches.size === 0
      ? "<p class=hint>No matches.</p>"
      : "";
    return;
  }

  // Grouped by node, the way an editor groups hits by file.
  const groups: { id: string; hits: number[] }[] = [];
  for (const [index, hit] of state.hits.entries()) {
    const last = groups[groups.length - 1];
    if (last && last.id === hit.nodeId) last.hits.push(index);
    else groups.push({ id: hit.nodeId, hits: [index] });
  }

  const shown = state.hits.length < state.hitTotal
    ? `${state.hitTotal} hits in ${state.matches.size} nodes · showing first ${state.hits.length}`
    : `${state.hitTotal} ${state.hitTotal === 1 ? "hit" : "hits"} in ${plural(state.matches.size, "node", "nodes")}`;

  box.innerHTML = `<h3>${shown}</h3><ol class=hits>${groups.map(renderGroup).join("")}</ol>`;
}

function renderGroup(group: { id: string; hits: number[] }): string {
  const placed = state.layout?.byId.get(group.id);
  const name = placed ? nodeLabel(placed.node) : group.id;
  const lines = group.hits.map((index) => {
    const hit = state.hits[index]!;
    const source = sourceOf(hit);
    const s = snippet(source, hit.start, hit.length);
    const current = index === state.current ? " class=current" : "";
    const field = hit.field === "title" ? "<span class=field>title </span>" : "";
    return `<button${current} data-hit="${index}" title="${escape(s.before + s.hit + s.after)}">${field}${
      s.truncatedStart ? "…" : ""
    }${escape(s.before)}<mark>${escape(s.hit)}</mark>${escape(s.after)}${s.truncatedEnd ? "…" : ""}</button>`;
  });
  return `<li class=hit-group><div class=hit-node>${escape(name)}</div>${lines.join("")}</li>`;
}

function sourceOf(hit: Match): string {
  const node = state.layout?.byId.get(hit.nodeId)?.node;
  if (!node) return "";
  if (hit.field === "text") return node.text;
  const title = node.meta?.["title"];
  return typeof title === "string" ? title : "";
}

function goToHit(index: number): void {
  const hit = state.hits[index];
  if (!hit) return;
  state.current = index;

  // Move the marker rather than rebuilding the list: rebuilding resets its scroll position,
  // which throws the reader back to the top every time they open a result.
  const box = el<HTMLElement>("results");
  box.querySelector("button.current")?.classList.remove("current");
  box.querySelector(`[data-hit="${index}"]`)?.classList.add("current");

  select(hit.nodeId);
  const placed = state.layout?.byId.get(hit.nodeId);
  if (placed) centerOn(placed);
  el<HTMLElement>("detail").querySelector("mark.current")?.scrollIntoView({ block: "center" });
}

function centerOn(placed: Placed): void {
  camera.centerOn(placed.x, placed.y, Math.max(camera.scale, 1.2));
  state.dirty = true;
}

// --- events ------------------------------------------------------------------

/**
 * Labels drawn by the last frame, so they can be clicked as well as read.
 *
 * One frame stale in the worst case — a click landing inside 16 ms of a zoom would test
 * against the previous positions. Panning and zooming both mark the view dirty, so in
 * practice a frame always intervenes.
 */
let labelBoxes: readonly LabelBox[] = [];

/**
 * What the pointer is over: a label box first, then the nearest dot.
 *
 * Labels win because they are opaque and large — clicking text and getting a neighbouring
 * node is worse than clicking text and getting the node it names. The dot radius is a
 * generosity of a few pixels around something 2px wide, so letting it override a label the
 * cursor is actually inside picked the wrong node about a third of the time when zoomed out.
 */
function under(sx: number, sy: number): Placed | undefined {
  if (!state.layout) return undefined;
  const labelled = pickLabel(labelBoxes, sx, sy);
  if (labelled !== undefined) return state.layout.byId.get(labelled);
  return pick(state.layout, camera, sx, sy);
}

let dragging = false;
let lastX = 0;
let lastY = 0;

canvas.addEventListener("pointerdown", (event) => {
  dragging = true;
  lastX = event.clientX;
  lastY = event.clientY;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointerup", (event) => {
  dragging = false;
  canvas.releasePointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event) => {
  if (dragging) {
    camera.panBy(event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
    state.dirty = true;
    return;
  }
  const hit = under(...local(event));
  const id = hit?.node.id;
  if (id !== state.hovered) {
    state.hovered = id;
    canvas.style.cursor = id ? "pointer" : "grab";
    state.dirty = true;
  }
});

canvas.addEventListener("click", (event) => {
  select(under(...local(event))?.node.id);
});

canvas.addEventListener("dblclick", (event) => {
  const hit = under(...local(event));
  if (hit) centerOn(hit);
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const [x, y] = local(event);
    camera.zoomAt(x, y, Math.exp(-event.deltaY * 0.0015));
    state.dirty = true;
  },
  { passive: false },
);

const local = (event: MouseEvent): [number, number] => {
  const box = canvas.getBoundingClientRect();
  return [event.clientX - box.left, event.clientY - box.top];
};

el<HTMLElement>("detail").addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest("[data-goto]");
  if (!target) return;
  const id = target.getAttribute("data-goto")!;
  select(id);
  const placed = state.layout?.byId.get(id);
  if (placed) centerOn(placed);
});

el<HTMLInputElement>("file").addEventListener("change", (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) void loadFile(file);
});

el<HTMLSelectElement>("tree").addEventListener("change", (event) => {
  showTree(Number((event.target as HTMLSelectElement).value));
});

// Debounced: on a 12,000-node tree one pass costs about 25 ms, so searching on every
// keystroke makes the field feel like it is lagging behind the typing.
let searchTimer: ReturnType<typeof setTimeout> | undefined;
el<HTMLInputElement>("search").addEventListener("input", (event) => {
  const value = (event.target as HTMLInputElement).value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => search(value), 120);
});

el<HTMLElement>("results").addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest("[data-hit]");
  if (target) goToHit(Number(target.getAttribute("data-hit")));
});

// Enter steps through the hits without leaving the field, as in an editor's find box.
el<HTMLInputElement>("search").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !state.hits.length) return;
  event.preventDefault();
  const step = event.shiftKey ? -1 : 1;
  const from = state.current ?? (step === 1 ? -1 : 0);
  const next = (from + step + state.hits.length) % state.hits.length;
  goToHit(next);
  el<HTMLElement>("results").querySelector("button.current")?.scrollIntoView({ block: "nearest" });
});

el<HTMLButtonElement>("reset").addEventListener("click", fitToView);

for (const type of ["dragover", "drop"] as const) {
  document.addEventListener(type, (event) => {
    event.preventDefault();
    if (type !== "drop") return;
    const file = (event as DragEvent).dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  });
}

// --- resizable panels --------------------------------------------------------

/**
 * Drag a panel edge to resize it. The widths live in CSS custom properties, so the layout
 * stays declarative and the default remains viewport-relative — a fixed 380 px panel left
 * only 500 px of canvas on a 1080p screen.
 */
function makeResizable(grip: HTMLElement, property: string, edge: "left" | "right"): void {
  grip.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    grip.classList.add("dragging");

    const move = (moveEvent: PointerEvent) => {
      const width = edge === "right" ? moveEvent.clientX : window.innerWidth - moveEvent.clientX;
      // Leave the canvas at least half the window; a panel wider than the graph is useless.
      const limit = Math.min(640, window.innerWidth / 2);
      document.body.style.setProperty(property, `${Math.round(Math.min(Math.max(width, 160), limit))}px`);
    };
    const stop = () => {
      grip.classList.remove("dragging");
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", stop);
      state.dirty = true;
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", stop);
  });

  // Double-click restores the responsive default.
  grip.addEventListener("dblclick", () => {
    document.body.style.removeProperty(property);
    state.dirty = true;
  });
}

makeResizable(el<HTMLElement>("grip-results"), "--results", "right");
makeResizable(el<HTMLElement>("grip-detail"), "--detail", "left");

// --- frame loop --------------------------------------------------------------

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(canvas.clientHeight * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  camera.resize(canvas.clientWidth, canvas.clientHeight);
  state.dirty = true;
}

/** Rolling frame times. Reported as ms per frame, since fps alone depends on how many
 *  events happen to arrive — this is the number that says whether 60 fps is reachable. */
const frameTimes: number[] = [];

function frame(): void {
  if (state.dirty && state.layout) {
    state.dirty = false;
    const started = performance.now();
    const drawn = draw(ctx, {
      layout: state.layout,
      camera,
      ...(state.selected && { selected: state.selected }),
      path: state.path,
      matches: state.matches,
      ...(state.hovered && { hovered: state.hovered }),
    });

    labelBoxes = drawn.labelBoxes;
    frameTimes.push(performance.now() - started);
    if (frameTimes.length > 30) frameTimes.shift();
    const average = frameTimes.reduce((sum, t) => sum + t, 0) / frameTimes.length;
    el<HTMLElement>("perf").textContent =
      `${average.toFixed(1)} ms/frame (${Math.min(60, Math.round(1000 / average))} fps) · ` +
      `${drawn.nodes} nodes, ${drawn.edges} edges, ${drawn.labels} labels`;
  }
  requestAnimationFrame(frame);
}

function setStatus(text: string, kind: "ok" | "warn" | "error" | "" = ""): void {
  const status = el<HTMLElement>("status");
  status.textContent = text;
  status.className = kind;
}

/** Collapsed by default: the summary line matters on every load, the node ids rarely. */
function setIssues(issues: Issue[]): void {
  const box = el<HTMLElement>("issues");
  if (!issues.length) {
    box.innerHTML = "";
    return;
  }
  const count = plural(issues.length, "warning", "warnings");
  box.innerHTML = `<details><summary>${count}</summary><pre>${escape(formatIssues(issues))}</pre></details>`;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const escape = (value: string) =>
  value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const format = (value: unknown) =>
  Array.isArray(value) ? value.join(", ") : typeof value === "object" && value ? JSON.stringify(value) : String(value);

// ResizeObserver, not window.resize: the canvas also changes size when the layout around
// it does, and a window listener misses that entirely.
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);

/**
 * Inside a VS Code webview the file arrives by message, because the webview cannot read the
 * workspace and `fetch` has nothing to fetch. Everywhere else the page loads it itself.
 */
declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

if (typeof acquireVsCodeApi === "function") {
  const host = acquireVsCodeApi();
  document.body.classList.add("embedded");
  window.addEventListener("message", (event: MessageEvent<{ type?: string; name?: string; text?: string }>) => {
    const message = event.data;
    if (message?.type === "tree" && typeof message.text === "string") {
      open(message.name ?? "document", message.text);
    }
  });
  // The host must not post before this listener exists, so it waits for this.
  host.postMessage({ type: "ready" });
} else {
  const requested = new URLSearchParams(location.search).get("file");
  void loadUrl(requested ?? EXAMPLE, !requested);
}

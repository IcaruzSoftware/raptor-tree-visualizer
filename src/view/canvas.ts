import { nodeLabel } from "../core/graph.js";
import type { Camera } from "./camera.js";
import type { Layout, Placed } from "./layout.js";

export interface Scene {
  layout: Layout;
  camera: Camera;
  selected?: string;
  /** Selected node up to its root — drawn on top. */
  path: Set<string>;
  /** Search hits. */
  matches: Set<string>;
  hovered?: string;
}

/** One colour per level, leaves dimmest so 11,000 of them do not drown the structure. */
const LEVEL_COLOURS = ["#5b6b80", "#4c9aff", "#8b5cf6", "#f59e0b", "#ef4444"];
const DETACHED = "#f43f5e";
const MATCH = "#facc15";

const colourFor = (p: Placed) =>
  p.detached ? DETACHED : LEVEL_COLOURS[Math.min(p.node.level, LEVEL_COLOURS.length - 1)]!;

/** Screen-space radius: constant regardless of zoom, so zooming out gives dots not blobs. */
const dotFor = (level: number) => 1.6 + level * 1.7;

/** A label needs this many screen pixels of arc to be worth drawing. */
const LABEL_ROOM = 46;
const LINE_HEIGHT = 15;
const LABEL_WIDTH = 42;
/** Enough for ~200 characters, which covers all but the longest titles. */
const MAX_LABEL_LINES = 5;
/** Cap on labels considered per frame, so collision testing stays cheap when zoomed out. */
const MAX_LABEL_CANDIDATES = 200;

type Box = [x: number, y: number, width: number, height: number];

const overlaps = (a: Box, b: Box) =>
  a[0] < b[0] + b[2] + 4 && b[0] < a[0] + a[2] + 4 && a[1] < b[1] + b[3] + 2 && b[1] < a[1] + a[3] + 2;

/** A label as actually drawn, so hit-testing can target what the reader sees. */
export interface LabelBox {
  id: string;
  box: Box;
}

export interface DrawStats {
  nodes: number;
  edges: number;
  labels: number;
  /** Boxes of the labels this frame drew, in the order they were placed. */
  labelBoxes: LabelBox[];
}

export function draw(ctx: CanvasRenderingContext2D, scene: Scene): DrawStats {
  const { layout, camera } = scene;
  const { width, height } = ctx.canvas;
  const view = camera.viewport();

  ctx.fillStyle = "#0d1117";
  ctx.fillRect(0, 0, width, height);

  const visible = (p: Placed) =>
    p.x >= view.left && p.x <= view.right && p.y >= view.top && p.y <= view.bottom;

  // Edges first, batched into one path per style. Twelve thousand individual strokes would
  // cost more than everything else combined.
  //
  // Opacity has to fall with edge count: thousands of half-transparent lines converging on
  // one ring accumulate into a sheet brighter than the nodes drawn on top of it, so at a
  // fixed alpha the structure disappears exactly when there is most of it to see. The
  // count comes out of the same pass that builds the path, since the stroke style is only
  // needed once the path is complete.
  let edges = 0;
  ctx.lineWidth = 1;
  for (const irregular of [false, true]) {
    ctx.beginPath();
    let count = 0;
    for (const edge of layout.edges) {
      if (edge.irregular !== irregular) continue;
      if (!visible(edge.from) && !visible(edge.to)) continue;
      ctx.moveTo(camera.screenX(edge.from.x), camera.screenY(edge.from.y));
      ctx.lineTo(camera.screenX(edge.to.x), camera.screenY(edge.to.y));
      count++;
    }
    if (!count) continue;
    edges += count;
    // Irregular edges stay clearly visible; there are never many of them.
    ctx.strokeStyle = irregular
      ? "rgba(244,63,94,0.55)"
      : `rgba(148,163,184,${Math.min(0.3, Math.max(0.04, 7 / Math.sqrt(count))).toFixed(3)})`;
    ctx.stroke();
  }

  // Nodes, one batched path per colour.
  const buckets = new Map<string, Placed[]>();
  let nodes = 0;
  for (const p of layout.nodes) {
    if (!visible(p)) continue;
    nodes++;
    const colour = scene.matches.has(p.node.id) ? MATCH : colourFor(p);
    const bucket = buckets.get(colour);
    if (bucket) bucket.push(p);
    else buckets.set(colour, [p]);
  }
  for (const [colour, group] of buckets) {
    ctx.beginPath();
    for (const p of group) {
      const x = camera.screenX(p.x);
      const y = camera.screenY(p.y);
      const r = dotFor(p.node.level) * (scene.matches.has(p.node.id) ? 1.8 : 1);
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = colour;
    ctx.fill();
  }

  drawPath(ctx, scene);

  // Labels last so nothing paints over them.
  //
  // Arc room alone is not enough: it measures vertical separation, but labels are wide.
  // Two neighbours on a ring running horizontally across the view are far apart along the
  // arc and still write over each other. So candidates are ranked by importance and each
  // is placed only if its box is still free.
  const candidates: { p: Placed; forced: boolean; lines: string[]; box: Box; edge: number; align: "left" | "right" }[] = [];
  ctx.font = `${LINE_HEIGHT - 3}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textBaseline = "middle";

  for (const p of layout.nodes) {
    if (!visible(p)) continue;
    const forced = p.node.id === scene.selected || p.node.id === scene.hovered;
    const room = p.arc * Math.max(p.radius, 160) * camera.scale;
    if (!forced && room < LABEL_ROOM) continue;
    if (candidates.length >= MAX_LABEL_CANDIDATES && !forced) continue;

    // wrapLabel already stops once the text runs out, so it just gets the maximum. Passing
    // a count estimated from the character length under-counted whenever words were long
    // enough to break early, which truncated exactly the titles that needed the room.
    const lines = wrapLabel(nodeLabel(p.node), LABEL_WIDTH, MAX_LABEL_LINES);
    const x = camera.screenX(p.x);
    const y = camera.screenY(p.y);
    const align = p.x < 0 ? "right" : "left";
    const offset = dotFor(p.node.level) + 6;
    const edge = align === "right" ? x - offset : x + offset;
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const height = lines.length * LINE_HEIGHT;

    candidates.push({
      p, forced, lines, edge, align,
      box: [align === "right" ? edge - width : edge, y - height / 2, width, height],
    });
  }

  // Selected and hovered first, then higher levels, then bigger subtrees: the labels that
  // orient you win over the ones that merely fill space.
  candidates.sort(
    (a, b) =>
      Number(b.forced) - Number(a.forced) || b.p.node.level - a.p.node.level || b.p.leaves - a.p.leaves,
  );

  const taken: Box[] = [];
  const labelBoxes: LabelBox[] = [];
  let labels = 0;
  for (const c of candidates) {
    if (!c.forced && taken.some((box) => overlaps(box, c.box))) continue;
    taken.push(c.box);

    const [bx, by, bw, bh] = c.box;
    // Record the painted rectangle, not the text bounds: what is visible is what can be
    // clicked. A 2-pixel dot is an unfair target next to a 200-pixel label.
    const painted: Box = [bx - 3, by - 2, bw + 6, bh + 4];
    labelBoxes.push({ id: c.p.node.id, box: painted });

    ctx.fillStyle = "rgba(13,17,23,0.78)";
    ctx.fillRect(...painted);

    ctx.textAlign = c.align;
    ctx.fillStyle = c.forced ? "#ffffff" : "#c9d1d9";
    for (const [index, line] of c.lines.entries()) {
      ctx.fillText(line, c.edge, by + LINE_HEIGHT * (index + 0.5));
    }
    labels++;
  }

  return { nodes, edges, labels, labelBoxes };
}

function drawPath(ctx: CanvasRenderingContext2D, scene: Scene): void {
  if (!scene.path.size) return;
  const { camera, layout } = scene;

  ctx.beginPath();
  for (const edge of layout.edges) {
    if (!scene.path.has(edge.from.node.id) || !scene.path.has(edge.to.node.id)) continue;
    ctx.moveTo(camera.screenX(edge.from.x), camera.screenY(edge.from.y));
    ctx.lineTo(camera.screenX(edge.to.x), camera.screenY(edge.to.y));
  }
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineWidth = 1;

  for (const id of scene.path) {
    const p = layout.byId.get(id);
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(camera.screenX(p.x), camera.screenY(p.y), dotFor(p.node.level) + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = id === scene.selected ? "#ffffff" : "#e2e8f0";
    ctx.fill();
  }
}

/** Break a label into at most `lines` lines of about `width` characters, on word bounds. */
export function wrapLabel(text: string, width: number, lines: number): string[] {
  if (lines <= 1) return [text.length > width ? `${text.slice(0, width - 1)}…` : text];

  const out: string[] = [];
  let rest = text;
  while (rest && out.length < lines) {
    if (rest.length <= width) {
      out.push(rest);
      break;
    }
    const last = out.length === lines - 1;
    if (last) {
      out.push(`${rest.slice(0, width - 1)}…`);
      break;
    }
    const cut = rest.lastIndexOf(" ", width);
    const at = cut > width * 0.5 ? cut : width;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  return out;
}

/** The label under a screen point, if any. Later labels win, matching what is drawn on top. */
export function pickLabel(boxes: readonly LabelBox[], sx: number, sy: number): string | undefined {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const [x, y, width, height] = boxes[i]!.box;
    if (sx >= x && sx <= x + width && sy >= y && sy <= y + height) return boxes[i]!.id;
  }
  return undefined;
}

/**
 * Nearest node within `radius` screen pixels of a screen point.
 *
 * Compares in world space: converting the cursor once beats projecting every node on every
 * pointer move.
 */
export function pick(layout: Layout, camera: Camera, sx: number, sy: number, radius = 14): Placed | undefined {
  const wx = camera.worldX(sx);
  const wy = camera.worldY(sy);
  let best: Placed | undefined;
  let bestDistance = (radius / camera.scale) ** 2;
  for (const p of layout.nodes) {
    const distance = (p.x - wx) ** 2 + (p.y - wy) ** 2;
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = p;
    }
  }
  return best;
}

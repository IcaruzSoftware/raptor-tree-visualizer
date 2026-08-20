import { describe, expect, it } from "vitest";

import { Camera } from "../src/view/camera.js";
import { pickLabel, wrapLabel } from "../src/view/canvas.js";

describe("wrapLabel", () => {
  it("returns one truncated line when only one is allowed", () => {
    expect(wrapLabel("a very long label indeed", 10, 1)).toEqual(["a very lo…"]);
  });

  it("leaves a short label alone", () => {
    expect(wrapLabel("short", 10, 3)).toEqual(["short"]);
  });

  it("breaks on word boundaries", () => {
    expect(wrapLabel("alpha beta gamma delta", 12, 3)).toEqual(["alpha beta", "gamma delta"]);
  });

  it("truncates the last allowed line", () => {
    const lines = wrapLabel("alpha beta gamma delta epsilon zeta", 12, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
  });

  it("breaks mid-word when a word is longer than the width", () => {
    expect(wrapLabel("unbrechbareswortohnegrenzen ende", 10, 2)).toEqual(["unbrechbar", "eswortohn…"]);
  });
});

describe("Camera", () => {
  it("round-trips between world and screen", () => {
    const camera = new Camera(800, 600);
    camera.centerOn(50, -20, 2.5);
    expect(camera.worldX(camera.screenX(123))).toBeCloseTo(123, 6);
    expect(camera.worldY(camera.screenY(-45))).toBeCloseTo(-45, 6);
  });

  it("puts the centred point in the middle of the viewport", () => {
    const camera = new Camera(800, 600);
    camera.centerOn(10, 20, 1);
    expect(camera.screenX(10)).toBe(400);
    expect(camera.screenY(20)).toBe(300);
  });

  it("keeps the point under the cursor fixed while zooming", () => {
    const camera = new Camera(800, 600);
    camera.centerOn(0, 0, 1);
    const before = [camera.worldX(700), camera.worldY(100)];
    camera.zoomAt(700, 100, 3);
    expect(camera.worldX(700)).toBeCloseTo(before[0]!, 6);
    expect(camera.worldY(100)).toBeCloseTo(before[1]!, 6);
    expect(camera.scale).toBe(3);
  });

  it("clamps the zoom range", () => {
    const camera = new Camera(800, 600);
    camera.zoomAt(400, 300, 1e6);
    expect(camera.scale).toBe(40);
    camera.zoomAt(400, 300, 1e-9);
    expect(camera.scale).toBe(0.02);
  });

  it("pans in screen pixels regardless of zoom", () => {
    const camera = new Camera(800, 600);
    camera.centerOn(0, 0, 2);
    camera.panBy(100, 0);
    expect(camera.x).toBe(-50);
  });

  it("reports a viewport that contains the centre", () => {
    const camera = new Camera(800, 600);
    camera.centerOn(0, 0, 1);
    const view = camera.viewport(0);
    expect(view.left).toBe(-400);
    expect(view.right).toBe(400);
    expect(view.top).toBe(-300);
    expect(view.bottom).toBe(300);
  });
});

describe("wrapLabel with real-world titles", () => {
  it("does not truncate when the text fits in the allowed lines", () => {
    const title = "Konsolidierung mehrerer Personengesellschaften mit Erstellung der Kapitalkontenentwicklung und E-Bilanz";
    const lines = wrapLabel(title, 42, 5);
    expect(lines.join(" ")).not.toContain("…");
    expect(lines.join(" ").replace(/\s+/g, " ")).toBe(title);
  });

  it("uses only as many lines as the text needs", () => {
    expect(wrapLabel("two short words", 42, 5)).toHaveLength(1);
  });

  it("truncates only once the maximum is genuinely exceeded", () => {
    const lines = wrapLabel("word ".repeat(80).trim(), 42, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatch(/…$/);
  });
});

describe("pickLabel", () => {
  const boxes = [
    { id: "a", box: [10, 10, 100, 20] as [number, number, number, number] },
    { id: "b", box: [200, 50, 80, 30] as [number, number, number, number] },
    { id: "c", box: [50, 15, 100, 20] as [number, number, number, number] }, // overlaps a
  ];

  it("finds the label under a point", () => {
    expect(pickLabel(boxes, 20, 15)).toBe("a");
    expect(pickLabel(boxes, 210, 60)).toBe("b");
  });

  it("includes the edges, since the painted rectangle is the target", () => {
    // b does not overlap anything, so its own corners are unambiguous
    expect(pickLabel(boxes, 200, 50)).toBe("b");
    expect(pickLabel(boxes, 280, 80)).toBe("b");
    expect(pickLabel(boxes, 199, 50)).toBeUndefined();
    expect(pickLabel(boxes, 281, 80)).toBeUndefined();
  });

  it("returns nothing outside every box", () => {
    expect(pickLabel(boxes, 0, 0)).toBeUndefined();
    expect(pickLabel(boxes, 150, 100)).toBeUndefined();
    expect(pickLabel([], 10, 10)).toBeUndefined();
  });

  it("prefers the label drawn last, which is the one painted on top", () => {
    // (60, 20) is inside both a and c; c was drawn later
    expect(pickLabel(boxes, 60, 20)).toBe("c");
  });
});

/**
 * Pan and zoom as a plain scale-and-translate transform.
 *
 * The projection methods are scalar on purpose. Returning `[x, y]` tuples is nicer to
 * read, but the draw loop calls them twice per edge — some 37,000 short-lived arrays per
 * frame at 12,000 nodes, which is pure garbage-collector pressure for no gain.
 */
export class Camera {
  scale = 1;
  x = 0;
  y = 0;

  constructor(
    private width: number,
    private height: number,
  ) {}

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  screenX(x: number): number {
    return (x - this.x) * this.scale + this.width / 2;
  }

  screenY(y: number): number {
    return (y - this.y) * this.scale + this.height / 2;
  }

  worldX(sx: number): number {
    return (sx - this.width / 2) / this.scale + this.x;
  }

  worldY(sy: number): number {
    return (sy - this.height / 2) / this.scale + this.y;
  }

  panBy(dx: number, dy: number): void {
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
  }

  /** Zoom keeping the world point under the cursor fixed. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const wx = this.worldX(sx);
    const wy = this.worldY(sy);
    this.scale = clamp(this.scale * factor, 0.02, 40);
    this.x += wx - this.worldX(sx);
    this.y += wy - this.worldY(sy);
  }

  centerOn(x: number, y: number, scale = this.scale): void {
    this.x = x;
    this.y = y;
    this.scale = clamp(scale, 0.02, 40);
  }

  /** World-space rectangle currently visible, with a margin so edges are not clipped. */
  viewport(margin = 100): { left: number; right: number; top: number; bottom: number } {
    return {
      left: this.worldX(-margin),
      top: this.worldY(-margin),
      right: this.worldX(this.width + margin),
      bottom: this.worldY(this.height + margin),
    };
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

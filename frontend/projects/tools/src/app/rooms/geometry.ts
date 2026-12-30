import { Box, Item, Rect, Rotation } from './model';

/** Plain geometry of the room planner (features.md "Tools", `/rooms`). Lengths in cm,
 * plan coordinates: x to the right, y down the plan, z up. */

export interface Bounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** A box placed in the room: its footprint, bottom and top. */
export interface WorldBox extends Bounds {
  z0: number;
  z1: number;
  color: string;
}

/** A wall: vertical on the plan (`v`, at x = `c`, from y = `a` to `b`) or
 * horizontal (at y = `c`, from x = `a` to `b`). `n` points out of the room. */
export interface Wall {
  v: boolean;
  c: number;
  a: number;
  b: number;
  n: -1 | 1;
}

export interface RoomGeometry {
  /** The floor, cut into rectangles that don't overlap. */
  cells: Bounds[];
  walls: Wall[];
  /** Floor area, in cm². */
  area: number;
  bbox: Bounds;
}

export const EPS = 0.01;
export const uniq = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
const inRect = (r: Rect, x: number, y: number) =>
  x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d;
const onFloor = (rects: readonly Rect[], x: number, y: number) =>
  rects.some((r) => inRect(r, x, y));

/** Splits the room's bounding box along every rectangle edge, keeps the cells on
 * the floor, and walks their borders to find the walls (merged end to end). */
export function roomGeometry(rects: readonly Rect[]): RoomGeometry {
  const xs = uniq(rects.flatMap((r) => [r.x, r.x + r.w]));
  const ys = uniq(rects.flatMap((r) => [r.y, r.y + r.d]));
  const I = xs.length - 1;
  const J = ys.length - 1;
  const floor: boolean[][] = [];
  const cells: Bounds[] = [];
  let area = 0;
  for (let i = 0; i < I; i++) {
    floor[i] = [];
    for (let j = 0; j < J; j++) {
      const on = onFloor(rects, (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2);
      floor[i][j] = on;
      if (on) {
        cells.push({ x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] });
        area += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
      }
    }
  }
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < I && j < J && floor[i][j];
  const pieces: Wall[] = [];
  for (let i = 0; i < I; i++) {
    for (let j = 0; j < J; j++) {
      if (!floor[i][j]) continue;
      if (!at(i - 1, j)) pieces.push({ v: true, c: xs[i], a: ys[j], b: ys[j + 1], n: -1 });
      if (!at(i + 1, j)) pieces.push({ v: true, c: xs[i + 1], a: ys[j], b: ys[j + 1], n: 1 });
      if (!at(i, j - 1)) pieces.push({ v: false, c: ys[j], a: xs[i], b: xs[i + 1], n: -1 });
      if (!at(i, j + 1)) pieces.push({ v: false, c: ys[j + 1], a: xs[i], b: xs[i + 1], n: 1 });
    }
  }
  pieces.sort((p, q) => +p.v - +q.v || p.c - q.c || p.n - q.n || p.a - q.a);
  const walls: Wall[] = [];
  for (const piece of pieces) {
    const last = walls.at(-1);
    if (
      last &&
      last.v === piece.v &&
      last.c === piece.c &&
      last.n === piece.n &&
      last.b === piece.a
    ) {
      last.b = piece.b;
    } else {
      walls.push({ ...piece });
    }
  }
  const bbox = rects.length
    ? {
        x0: Math.min(...rects.map((r) => r.x)),
        y0: Math.min(...rects.map((r) => r.y)),
        x1: Math.max(...rects.map((r) => r.x + r.w)),
        y1: Math.max(...rects.map((r) => r.y + r.d)),
      }
    : { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { cells, walls, area, bbox };
}

/** True when the whole of `b` is on the floor. */
export function covered(rects: readonly Rect[], b: Bounds): boolean {
  const x0 = b.x0 + EPS;
  const x1 = b.x1 - EPS;
  const y0 = b.y0 + EPS;
  const y1 = b.y1 - EPS;
  const edges = (lo: number, hi: number, values: number[]) =>
    uniq([lo, hi, ...values.filter((v) => v > lo && v < hi)]);
  const xs = edges(
    x0,
    x1,
    rects.flatMap((r) => [r.x, r.x + r.w]),
  );
  const ys = edges(
    y0,
    y1,
    rects.flatMap((r) => [r.y, r.y + r.d]),
  );
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (!onFloor(rects, (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)) return false;
    }
  }
  return true;
}

/** Distance from (x, y) to the nearest wall in direction (dx, dy), one of the axes. */
export function distanceToWall(
  walls: readonly Wall[],
  x: number,
  y: number,
  dx: number,
  dy: number,
): number {
  let best = Infinity;
  for (const w of walls) {
    if (dx && w.v && y >= w.a && y <= w.b) {
      const t = (w.c - x) * dx;
      if (t > -EPS && t < best) best = t;
    }
    if (dy && !w.v && x >= w.a && x <= w.b) {
      const t = (w.c - y) * dy;
      if (t > -EPS && t < best) best = t;
    }
  }
  return best;
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/** A piece's size before rotation: the bounding box of its boxes. */
export function pieceSize(boxes: readonly Box[]): { w: number; d: number; h: number } {
  return {
    w: Math.max(...boxes.map((b) => b.x + b.w)),
    d: Math.max(...boxes.map((b) => b.y + b.d)),
    h: Math.max(...boxes.map((b) => b.z + b.h)),
  };
}

/** The same boxes, moved so the piece's top-left corner is at 0, 0: its footprint
 * then has no empty strip. Heights stay (a wall shelf keeps its own). */
export function fromCorner(boxes: readonly Box[]): Box[] {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return boxes.map((b) => ({ ...b, x: b.x - x, y: b.y - y }));
}

/** Its footprint on the plan, once rotated. */
export function footprint(item: Pick<Item, 'boxes' | 'rot'>): { w: number; d: number } {
  const { w, d } = pieceSize(item.boxes);
  return item.rot % 180 ? { w: d, d: w } : { w, d };
}

export function bounds(item: Item): Bounds {
  const { x, y } = item;
  const f = footprint(item);
  return { x0: x - f.w / 2, x1: x + f.w / 2, y0: y - f.d / 2, y1: y + f.d / 2 };
}

/** Where the front of a piece faces on the plan: +y at 0°, turning clockwise. */
export const FRONT: Record<Rotation, [number, number]> = {
  0: [0, 1],
  90: [-1, 0],
  180: [0, -1],
  270: [1, 0],
};

/** The piece's boxes in room coordinates, rotated about the centre of its footprint. */
export function worldBoxes(item: Item): WorldBox[] {
  const { w, d } = pieceSize(item.boxes);
  const angle = (item.rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  // Clockwise on the plan (y down): (u, v) → (u·cos − v·sin, u·sin + v·cos).
  const turn = (u: number, v: number) => [u * cos - v * sin, u * sin + v * cos];
  return item.boxes.map((b) => {
    const [ax, ay] = turn(b.x - w / 2, b.y - d / 2);
    const [bx, by] = turn(b.x + b.w - w / 2, b.y + b.d - d / 2);
    return {
      x0: item.x + Math.min(ax, bx),
      x1: item.x + Math.max(ax, bx),
      y0: item.y + Math.min(ay, by),
      y1: item.y + Math.max(ay, by),
      z0: item.z + b.z,
      z1: item.z + b.z + b.h,
      color: b.color,
    };
  });
}

export const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  a0 < b1 - EPS && b0 < a1 - EPS;

/** True when one box is above the other, at any height. */
const boxesAlign = (a: WorldBox, b: WorldBox) =>
  overlap(a.x0, a.x1, b.x0, b.x1) && overlap(a.y0, a.y1, b.y0, b.y1);

const boxesTouch = (a: WorldBox, b: WorldBox) =>
  boxesAlign(a, b) && overlap(a.z0, a.z1, b.z0, b.z1);

/** Ids of the pieces that share space with another one, box against box, so a
 * shelf over a desk isn't a collision. */
export function collisions(items: readonly Item[]): Set<number> {
  const placed = items.map((item) => ({ id: item.id, boxes: worldBoxes(item) }));
  const hit = new Set<number>();
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      if (a.boxes.some((p) => b.boxes.some((q) => boxesTouch(p, q)))) {
        hit.add(a.id);
        hit.add(b.id);
      }
    }
  }
  return hit;
}

/** The height off the floor of a piece dropped where it is: 0 when it can stand there
 * (a chair between a table's legs), else the top of the highest box it is over. */
export function restingHeight(items: readonly Item[], item: Item): number {
  const boxes = worldBoxes({ ...item, z: 0 });
  const others = items.filter((i) => i.id !== item.id).flatMap(worldBoxes);
  if (!others.some((o) => boxes.some((b) => boxesTouch(b, o)))) return 0;
  return Math.max(...others.filter((o) => boxes.some((b) => boxesAlign(b, o))).map((o) => o.z1));
}

/** True when every box of the piece is over the floor: an L-shaped desk can go
 * around a corner of the room. */
const onRects = (rects: readonly Rect[], item: Item) =>
  worldBoxes(item).every((b) => covered(rects, b));

/** Ids of the pieces not fully on the floor. */
export function offFloor(rects: readonly Rect[], items: readonly Item[]): Set<number> {
  return new Set(items.filter((item) => !onRects(rects, item)).map((item) => item.id));
}

/** Where a piece ends up when dragged toward (nx, ny): as far as it fits along x,
 * then along y, so it slides along a wall and stops against it, never leaving the
 * floor. A piece already off the floor moves freely, so it can be brought back. */
export function moveTo(
  rects: readonly Rect[],
  item: Item,
  nx: number,
  ny: number,
): { x: number; y: number } {
  const fits = (x: number, y: number) => onRects(rects, { ...item, x, y });
  if (fits(nx, ny) || !fits(item.x, item.y)) return { x: nx, y: ny };
  const x = reach(item.x, nx, (v) => fits(v, item.y));
  const y = reach(item.y, ny, (v) => fits(x, v));
  return { x, y };
}

/** The furthest value from `from` toward `to` that is `ok` (`from` is). */
function reach(from: number, to: number, ok: (v: number) => boolean): number {
  if (ok(to)) return to;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 20; k++) {
    const mid = (lo + hi) / 2;
    if (ok(from + (to - from) * mid)) lo = mid;
    else hi = mid;
  }
  const v = from + (to - from) * lo;
  return ok(Math.round(v)) ? Math.round(v) : v;
}

/** The piece under a point of the plan, the topmost first. A point in the gap of a
 * piece (inside an L-shaped desk) picks what stands there, else the piece itself. */
export function pieceAt(items: readonly Item[], x: number, y: number): Item | undefined {
  const inside = (b: Bounds) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
  // The reverse of the drawing order: what is drawn last is on top.
  const topFirst = [...items].sort((a, b) => a.z - b.z).reverse();
  return (
    topFirst.find((item) => worldBoxes(item).some(inside)) ??
    topFirst.find((item) => inside(bounds(item)))
  );
}

export const nextItemId = (items: readonly Item[]) => Math.max(0, ...items.map((i) => i.id)) + 1;

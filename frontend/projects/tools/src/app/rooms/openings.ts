import { Bounds, EPS, Wall, overlap, uniq, worldBoxes } from './geometry';
import { Door, Item, Opening, Rect } from './model';

/** Doors and windows in the walls (features.md "Tools", `/rooms`). An opening keeps
 * the line of its wall and its place along it, so it is on a wall only while the
 * room's outline has one there: otherwise it is "off the walls" and flagged. */

export const MIN_OPENING = 20;
export const MAX_OPENINGS = 50;
/** Doors have no height of their own: a standard one, or up to a lower ceiling. */
export const DOOR_HEIGHT = 204;
/** How far (cm) the pointer leaves a wall before an opening jumps to a nearer one. */
const STICK = 40;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
export const wallLength = (wall: Wall) => wall.b - wall.a;

/** The wall an opening is on, all of its width included. */
export function wallOf(walls: readonly Wall[], o: Opening): Wall | undefined {
  return walls.find(
    (w) =>
      w.v === o.vertical &&
      w.n === o.n &&
      Math.abs(w.c - o.c) < EPS &&
      o.at > w.a - EPS &&
      o.at + o.w < w.b + EPS,
  );
}

/** The opening moved onto a wall, `offset` cm from the wall's start, or as close as
 * it fits. */
export function putOnWall<T extends Opening>(o: T, wall: Wall, offset: number): T {
  const at = wall.a + clamp(offset, 0, Math.max(0, wallLength(wall) - o.w));
  return { ...o, vertical: wall.v, c: wall.c, n: wall.n, at };
}

function distanceTo(wall: Wall, x: number, y: number): number {
  const [along, across] = wall.v ? [y, x] : [x, y];
  return Math.hypot(along - clamp(along, wall.a, wall.b), across - wall.c);
}

/** Where an opening ends up when dragged to (x, y): along its wall, or on the
 * nearest wall long enough once the pointer is well away from its own. `grab` is
 * how far from its middle it was picked up. */
export function dragOpening(
  walls: readonly Wall[],
  o: Opening,
  x: number,
  y: number,
  step: number,
  grab = 0,
): Opening {
  const own = wallOf(walls, o);
  const wall =
    own && distanceTo(own, x, y) <= STICK
      ? own
      : walls
          .filter((w) => wallLength(w) > o.w - EPS)
          .sort((p, q) => distanceTo(p, x, y) - distanceTo(q, x, y))[0];
  if (!wall) return o;
  const middle = (wall.v ? y : x) + (wall.v === o.vertical ? grab : 0);
  return putOnWall(o, wall, Math.round((middle - o.w / 2 - wall.a) / step) * step);
}

/** A new opening, in the middle of the longest wall where nothing is in the way. */
export function newOpening(
  kind: Opening['kind'],
  walls: readonly Wall[],
  openings: readonly Opening[],
  ceiling: number,
): Opening | null {
  const longest = [...walls].sort((p, q) => wallLength(q) - wallLength(p));
  if (!longest.length) return null;
  const place = { vertical: false, c: 0, n: 1 as const, at: 0 };
  const h = Math.min(120, ceiling);
  const wanted: Opening =
    kind === 'door'
      ? { kind, ...place, w: 80, opens: 'in', hinge: 'left' }
      : { kind, ...place, w: 120, sill: Math.min(90, ceiling - h), h };
  const onto = (wall: Wall) => {
    const w = Math.min(wanted.w, wallLength(wall));
    return putOnWall({ ...wanted, w }, wall, Math.round((wallLength(wall) - w) / 2));
  };
  const free = longest.find((wall) => {
    const o = onto(wall);
    return (
      o.w >= wanted.w &&
      !openings.some((p) => wallOf([wall], p) && overlap(o.at, o.at + o.w, p.at, p.at + p.w))
    );
  });
  return onto(free ?? longest[0]);
}

/** Keeps openings on the edges of a rectangle that is moved or resized: the wall
 * moved, it didn't disappear. */
export function followRect(openings: readonly Opening[], from: Rect, to: Rect): Opening[] {
  const side = (r: Rect, vertical: boolean) => (vertical ? [r.x, r.w] : [r.y, r.d]);
  return openings.map((o) => {
    const [across, thickness] = side(from, o.vertical);
    const [along, length] = side(from, !o.vertical);
    const onEdge =
      Math.abs(o.c - (o.n < 0 ? across : across + thickness)) < EPS &&
      o.at > along - EPS &&
      o.at + o.w < along + length + EPS;
    if (!onEdge) return o;
    const [toAcross, toThickness] = side(to, o.vertical);
    const [toAlong, toLength] = side(to, !o.vertical);
    // Resized along the wall, the opening stays where it is; moved, it goes with it.
    const shift = Math.abs(toLength - length) < EPS ? toAlong - along : 0;
    return { ...o, c: o.n < 0 ? toAcross : toAcross + toThickness, at: o.at + shift };
  });
}

/** An opening's bottom and top, under this ceiling. */
export function openingHeights(o: Opening, ceiling: number): [number, number] {
  return o.kind === 'door'
    ? [0, Math.min(DOOR_HEIGHT, ceiling)]
    : [Math.min(o.sill, ceiling), Math.min(o.sill + o.h, ceiling)];
}

/** What is left of [lo, hi] without the holes. */
function without(lo: number, hi: number, holes: [number, number][]): [number, number][] {
  const left: [number, number][] = [];
  let from = lo;
  for (const [a, b] of [...holes].sort((p, q) => p[0] - q[0])) {
    if (a > from + EPS) left.push([from, a]);
    from = Math.max(from, b);
  }
  if (hi > from + EPS) left.push([from, hi]);
  return left;
}

/** The stretches of a wall between its openings, on the plan. */
export function solidParts(wall: Wall, openings: readonly Opening[]): [number, number][] {
  const holes = openings
    .filter((o) => wallOf([wall], o))
    .map((o): [number, number] => [o.at, o.at + o.w]);
  return without(wall.a, wall.b, holes);
}

export interface Panel {
  a: number;
  b: number;
  z0: number;
  z1: number;
}

/** The wall as upright panels around its openings (which may overlap). */
export function wallPanels(wall: Wall, openings: readonly Opening[], ceiling: number): Panel[] {
  const on = openings.filter((o) => wallOf([wall], o));
  const cuts = uniq([wall.a, wall.b, ...on.flatMap((o) => [o.at, o.at + o.w])]);
  const panels: Panel[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    if (b - a < EPS) continue;
    const mid = (a + b) / 2;
    const holes = on
      .filter((o) => o.at < mid && o.at + o.w > mid)
      .map((o) => openingHeights(o, ceiling));
    for (const [z0, z1] of without(0, ceiling, holes)) panels.push({ a, b, z0, z1 });
  }
  return panels;
}

/** The end of a door that holds its hinges, and the other one, along the wall. Left
 * and right are seen from inside the room, facing the door. */
export function doorEnds(door: Door): { hinge: number; free: number } {
  // Facing up or right on the plan, left is the wall's start.
  const leftIsStart = door.vertical ? door.n > 0 : door.n < 0;
  const ends = [door.at, door.at + door.w];
  return (door.hinge === 'left') === leftIsStart
    ? { hinge: ends[0], free: ends[1] }
    : { hinge: ends[1], free: ends[0] };
}

/** The square on one side of a door, as deep as the door is wide: `inside` the room
 * (what it swings over when it opens in, and the way through) or outside. */
export function doorSquare(door: Door, inside: boolean): Bounds {
  const far = door.c + (inside ? -door.n : door.n) * door.w;
  const across = [Math.min(door.c, far), Math.max(door.c, far)];
  const along = [door.at, door.at + door.w];
  const [[x0, x1], [y0, y1]] = door.vertical ? [across, along] : [along, across];
  return { x0, x1, y0, y1 };
}

/** Ids of the pieces in a door's swing or in the way in front of it. A piece higher
 * than the door (a shelf above it) isn't; nor is anything under a window. */
export function blockingDoors(
  walls: readonly Wall[],
  openings: readonly Opening[],
  items: readonly Item[],
  ceiling: number,
): Set<number> {
  const doors = openings.filter((o) => o.kind === 'door' && wallOf(walls, o)) as Door[];
  const areas = doors.map((door) => ({
    ...doorSquare(door, true),
    top: openingHeights(door, ceiling)[1],
  }));
  const blocks = (item: Item) =>
    worldBoxes(item).some((b) =>
      areas.some(
        (a) =>
          overlap(a.x0, a.x1, b.x0, b.x1) && overlap(a.y0, a.y1, b.y0, b.y1) && b.z0 < a.top - EPS,
      ),
    );
  return new Set(items.filter(blocks).map((item) => item.id));
}

/** The plan's extent: the room, and the swing of the doors that open out of it. */
export function planBounds(
  room: Bounds,
  walls: readonly Wall[],
  openings: readonly Opening[],
): Bounds {
  const swings = openings
    .filter((o): o is Door => o.kind === 'door' && o.opens === 'out' && !!wallOf(walls, o))
    .map((door) => doorSquare(door, false));
  const all = [room, ...swings];
  return {
    x0: Math.min(...all.map((b) => b.x0)),
    x1: Math.max(...all.map((b) => b.x1)),
    y0: Math.min(...all.map((b) => b.y0)),
    y1: Math.max(...all.map((b) => b.y1)),
  };
}

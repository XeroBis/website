import { roomGeometry } from './geometry';
import { Door, Item, Rect, Window } from './model';
import {
  blockingDoors,
  doorEnds,
  dragOpening,
  followRect,
  newOpening,
  planBounds,
  putOnWall,
  solidParts,
  wallOf,
  wallPanels,
} from './openings';

const ROOM: Rect = { x: 0, y: 0, w: 400, d: 300 };
const { walls, bbox } = roomGeometry([ROOM]);
const top = walls.find((w) => !w.v && w.n < 0)!;
const right = walls.find((w) => w.v && w.n > 0)!;

const door = (extra: Partial<Door> = {}): Door => ({
  kind: 'door',
  vertical: false,
  c: 0,
  n: -1,
  at: 100,
  w: 80,
  opens: 'in',
  hinge: 'left',
  ...extra,
});
const pane = (extra: Partial<Window> = {}): Window => ({
  kind: 'window',
  vertical: false,
  c: 0,
  n: -1,
  at: 100,
  w: 120,
  sill: 90,
  h: 120,
  ...extra,
});
const piece = (x: number, y: number, z = 0): Item => ({
  id: 1,
  name: 'Box',
  x,
  y,
  z,
  rot: 0,
  boxes: [{ x: 0, y: 0, z: 0, w: 40, d: 40, h: 40, color: '#aabbcc' }],
  furniture_id: null,
});

describe('openings on walls', () => {
  it('are on a wall that covers all of their width', () => {
    expect(wallOf(walls, door())).toBe(top);
    expect(wallOf(walls, door({ at: 320 }))).toBe(top);
    expect(wallOf(walls, door({ at: 321 }))).toBeUndefined();
    expect(wallOf(walls, door({ n: 1 }))).toBeUndefined();
    expect(wallOf(walls, door({ c: 50 }))).toBeUndefined();
  });

  it('stop at the ends of the wall', () => {
    expect(putOnWall(door(), top, 999).at).toBe(320);
    expect(putOnWall(door(), right, -5)).toMatchObject({ vertical: true, c: 400, n: 1, at: 0 });
  });

  it('slide along their wall, and jump to another once well away from it', () => {
    expect(dragOpening(walls, door(), 203, 30, 5)).toMatchObject({ vertical: false, at: 165 });
    expect(dragOpening(walls, door(), 395, 35, 5)).toMatchObject({ vertical: false, at: 320 });
    expect(dragOpening(walls, door(), 395, 150, 5)).toMatchObject({
      vertical: true,
      c: 400,
      at: 110,
    });
  });

  it('come back to a wall long enough when dragged from nowhere', () => {
    const lost = pane({ c: -200, w: 350 });
    expect(dragOpening(walls, lost, 390, 150, 5)).toMatchObject({ vertical: false, at: 50 });
  });

  it('start on the longest free wall, within the ceiling', () => {
    const first = newOpening('door', walls, [], 250)!;
    expect(first).toMatchObject({ vertical: false, c: 0, at: 160, w: 80 });
    expect(newOpening('window', walls, [first], 250)).toMatchObject({ c: 300, sill: 90, h: 120 });
    expect(newOpening('window', walls, [], 100)).toMatchObject({ sill: 0, h: 100 });
  });
});

describe('followRect', () => {
  it('keeps openings on the edge that moves', () => {
    const side = door({ vertical: true, c: 400, n: 1 });
    const wider = { ...ROOM, w: 450 };
    // The right wall moved; along the top one, nothing did.
    expect(followRect([side, door()], ROOM, wider)).toEqual([{ ...side, c: 450 }, door()]);
  });

  it('carries every opening of a moved rectangle, and no other', () => {
    const elsewhere = door({ c: 900 });
    const moved = { ...ROOM, x: 30, y: -10 };
    expect(followRect([door(), elsewhere], ROOM, moved)).toEqual([
      door({ c: -10, at: 130 }),
      elsewhere,
    ]);
  });
});

describe('cutting walls', () => {
  it('leaves the stretches between openings', () => {
    const openings = [pane({ at: 150 }), door({ at: 100 }), door({ c: 300, n: 1 })];
    expect(solidParts(top, openings)).toEqual([
      [0, 100],
      [270, 400],
    ]);
  });

  it('keeps the wall under and over a window, and over a door', () => {
    expect(wallPanels(top, [pane()], 250)).toEqual([
      { a: 0, b: 100, z0: 0, z1: 250 },
      { a: 100, b: 220, z0: 0, z1: 90 },
      { a: 100, b: 220, z0: 210, z1: 250 },
      { a: 220, b: 400, z0: 0, z1: 250 },
    ]);
    expect(wallPanels(top, [door({ at: 0, w: 400 })], 250)).toEqual([
      { a: 0, b: 400, z0: 204, z1: 250 },
    ]);
    // A ceiling lower than a door: open all the way up.
    expect(wallPanels(top, [door({ at: 0, w: 400 })], 180)).toEqual([]);
  });
});

describe('doors', () => {
  it('hang on the left or right as seen from inside, on every wall', () => {
    const hinges = walls.map((wall) => doorEnds(putOnWall(door(), wall, 0)).hinge);
    const starts = walls.map((wall) => (wall.v ? wall.n > 0 : wall.n < 0));
    expect(hinges).toEqual(starts.map((start) => (start ? 0 : 80)));
    expect(doorEnds(door({ hinge: 'right' }))).toEqual({ hinge: 180, free: 100 });
  });

  it('are blocked by a piece in their swing or in front, not beside, beyond or above', () => {
    const blocked = (item: Item, ...openings: (Door | Window)[]) =>
      blockingDoors(walls, openings, [item], 250).size > 0;
    expect(blocked(piece(140, 40), door())).toBe(true);
    expect(blocked(piece(140, 40), door({ opens: 'out' }))).toBe(true);
    expect(blocked(piece(80, 40), door())).toBe(false);
    expect(blocked(piece(140, 100), door())).toBe(false);
    expect(blocked(piece(140, 40, 204), door())).toBe(false);
    expect(blocked(piece(140, 40), pane())).toBe(false);
    // Its wall is gone: nothing to block.
    expect(blocked(piece(140, 40), door({ c: 10 }))).toBe(false);
  });

  it('that open out make the plan larger', () => {
    expect(planBounds(bbox, walls, [door()])).toEqual(bbox);
    expect(planBounds(bbox, walls, [door({ opens: 'out' })])).toEqual({ ...bbox, y0: -80 });
  });
});

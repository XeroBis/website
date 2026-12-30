import {
  bounds,
  collisions,
  covered,
  distanceToWall,
  footprint,
  fromCorner,
  moveTo,
  nextItemId,
  offFloor,
  pieceAt,
  restingHeight,
  roomGeometry,
  worldBoxes,
} from './geometry';
import { Box, Item, Rect } from './model';

const box = (w: number, d: number, h: number, extra: Partial<Box> = {}): Box => ({
  x: 0,
  y: 0,
  z: 0,
  w,
  d,
  h,
  color: '#aabbcc',
  ...extra,
});

const item = (id: number, x: number, y: number, boxes: Box[], extra: Partial<Item> = {}): Item => ({
  id,
  name: `#${id}`,
  x,
  y,
  z: 0,
  rot: 0,
  boxes,
  furniture_id: null,
  ...extra,
});

// An L: 400 × 350, plus 220 × 200 on the right, from y = 150 down.
const L: Rect[] = [
  { x: 0, y: 0, w: 400, d: 350 },
  { x: 400, y: 150, w: 220, d: 200 },
];

describe('roomGeometry', () => {
  it('measures the floor and walls of a rectangle', () => {
    const g = roomGeometry([{ x: 0, y: 0, w: 400, d: 300 }]);
    expect(g.area).toBe(120_000);
    expect(g.bbox).toEqual({ x0: 0, y0: 0, x1: 400, y1: 300 });
    expect(g.walls).toHaveLength(4);
  });

  it('walks the outline of an L, with no wall where the rectangles meet', () => {
    const g = roomGeometry(L);
    expect(g.area).toBe(400 * 350 + 220 * 200);
    const lengths = g.walls.map((w) => w.b - w.a).sort((a, b) => a - b);
    // Top 400, left 350, bottom 620, right 200, the step 220 across and 150 down.
    expect(lengths).toEqual([150, 200, 220, 350, 400, 620]);
  });

  it('counts overlapping rectangles once', () => {
    const g = roomGeometry([
      { x: 0, y: 0, w: 300, d: 300 },
      { x: 100, y: 100, w: 300, d: 300 },
    ]);
    expect(g.area).toBe(300 * 300 * 2 - 200 * 200);
    expect(g.walls).toHaveLength(8);
  });
});

describe('covered', () => {
  it('is true only for a footprint fully on the floor', () => {
    expect(covered(L, { x0: 450, x1: 550, y0: 200, y1: 300 })).toBe(true);
    // Straddling the inner corner of the L, but on the floor everywhere.
    expect(covered(L, { x0: 350, x1: 450, y0: 200, y1: 300 })).toBe(true);
    // In the notch above the right part.
    expect(covered(L, { x0: 450, x1: 550, y0: 100, y1: 200 })).toBe(false);
  });
});

describe('distanceToWall', () => {
  it('finds the nearest wall in each direction', () => {
    const { walls } = roomGeometry(L);
    expect(distanceToWall(walls, 450, 100 + 0, 0, -1)).toBe(Infinity); // outside, nothing above
    expect(distanceToWall(walls, 500, 200, 0, -1)).toBe(50); // the step at y = 150
    expect(distanceToWall(walls, 500, 200, 1, 0)).toBe(120); // right wall at 620
    expect(distanceToWall(walls, 300, 100, 1, 0)).toBe(100); // the step at x = 400
  });
});

describe('pieces', () => {
  const desk = item(1, 100, 100, [box(120, 60, 75)]);

  it('swaps width and depth when turned a quarter', () => {
    expect(footprint(desk)).toEqual({ w: 120, d: 60 });
    expect(footprint({ ...desk, rot: 90 })).toEqual({ w: 60, d: 120 });
    expect(bounds({ ...desk, rot: 270 })).toEqual({ x0: 70, x1: 130, y0: 40, y1: 160 });
  });

  it('turns every box about the piece centre, clockwise', () => {
    // A 100 × 50 piece with a 20 × 50 box on its left end.
    const piece = item(1, 0, 0, [box(100, 50, 10), box(20, 50, 30, { z: 10 })]);
    const [, end] = worldBoxes(piece);
    expect(end).toMatchObject({ x0: -50, x1: -30, y0: -25, y1: 25, z0: 10, z1: 40 });
    // Turned 90° clockwise, the left end goes to the top.
    const [, turned] = worldBoxes({ ...piece, rot: 90 });
    expect(turned).toMatchObject({ x0: -25, x1: 25, y0: -50, y1: -30 });
  });

  it('flags pieces that share space, box against box', () => {
    const bed = item(1, 100, 100, [box(160, 200, 50)]);
    const lamp = item(2, 100, 100, [box(20, 20, 40)], { z: 50 });
    const chair = item(3, 150, 150, [box(50, 50, 90)]);
    const far = item(4, 900, 900, [box(50, 50, 90)]);
    expect([...collisions([bed, lamp, chair, far])].sort()).toEqual([1, 3]);
  });

  it('flags pieces off the floor', () => {
    const inside = item(1, 200, 200, [box(100, 100, 50)]);
    const notch = item(2, 500, 100, [box(100, 100, 50)]);
    expect([...offFloor(L, [inside, notch])]).toEqual([2]);
  });

  it('numbers new pieces after the highest id', () => {
    expect(nextItemId([])).toBe(1);
    expect(nextItemId([item(4, 0, 0, [box(1, 1, 1)]), item(2, 0, 0, [box(1, 1, 1)])])).toBe(5);
  });
});

describe('moveTo', () => {
  const piece = item(1, 200, 200, [box(100, 100, 50)]);

  it('goes where it is asked when that fits', () => {
    expect(moveTo(L, piece, 250, 220)).toEqual({ x: 250, y: 220 });
  });

  it('slides along a wall instead of crossing it', () => {
    // Asked past the left wall: stops against it and still takes the new y.
    expect(moveTo(L, piece, -100, 250)).toEqual({ x: 50, y: 250 });
  });

  it('stops against the wall when sliding is not possible', () => {
    expect(moveTo(L, piece, 200, -500)).toEqual({ x: 200, y: 50 });
  });

  it('moves a piece already off the floor freely, to bring it back', () => {
    const lost = { ...piece, x: 900, y: 900 };
    expect(moveTo(L, lost, 880, 880)).toEqual({ x: 880, y: 880 });
  });
});

describe('restingHeight', () => {
  const mat = item(1, 200, 200, [box(200, 200, 1)]);
  const desk = item(2, 200, 150, [box(120, 60, 75)]);
  const lamp = item(3, 200, 150, [box(20, 20, 40)]);

  it('puts a piece on top of the one it is dropped on', () => {
    const rack = item(4, 200, 250, [box(100, 100, 210)]);
    expect(restingHeight([mat, rack], rack)).toBe(1);
  });

  it('rests on the highest piece under it, without a collision', () => {
    const raised = { ...desk, z: 1 };
    const z = restingHeight([mat, raised, lamp], lamp);
    expect(z).toBe(76);
    expect(collisions([mat, raised, { ...lamp, z }]).size).toBe(0);
  });

  it('goes back to the floor when nothing is under it', () => {
    const away = { ...lamp, x: 350, y: 320, z: 75 };
    expect(restingHeight([mat, desk, away], away)).toBe(0);
    // Side by side isn't on top.
    const beside = { ...lamp, x: 270, z: 75 };
    expect(restingHeight([desk, beside], beside)).toBe(0);
  });
});

describe('pieces of several boxes', () => {
  const leg = (x: number, y: number) => box(5, 5, 70, { x, y });
  const table = [box(120, 80, 5, { z: 70 }), leg(0, 0), leg(115, 0), leg(0, 75), leg(115, 75)];
  const chair = box(40, 40, 45);
  // 200 × 160, 60 deep along the back and down the left side.
  const desk = [box(200, 60, 75), box(60, 100, 75, { y: 60 })];

  it('lets a chair between the legs, not into one', () => {
    const at = (x: number) => [item(1, 200, 150, table), item(2, x, 150, [chair])];
    expect(collisions(at(200)).size).toBe(0);
    expect(collisions([item(1, 200, 150, table), item(2, 150, 120, [chair])])).toEqual(
      new Set([1, 2]),
    );
  });

  it('leaves a chair dropped between the legs on the floor, else puts it on top', () => {
    const drop = (x: number, y: number) => {
      const seat = item(2, x, y, [chair], { z: 30 });
      return restingHeight([item(1, 200, 150, table), seat], seat);
    };
    expect(drop(200, 150)).toBe(0);
    expect(drop(150, 120)).toBe(75);
  });

  it('goes around a corner of the room, box by box', () => {
    // The L's floor misses x > 400, y < 150: the desk turned 180° has its gap there.
    const room: Rect[] = [
      { x: 0, y: 0, w: 400, d: 350 },
      { x: 400, y: 150, w: 220, d: 200 },
    ];
    const turned = item(1, 380, 210, desk, { rot: 270 });
    const gaps = [0, 90, 180, 270].map(
      (rot) => offFloor(room, [{ ...turned, rot: rot as Item['rot'] }]).size,
    );
    // Only one orientation has its empty corner over the missing one.
    expect(gaps.filter((n) => n === 0)).toHaveLength(1);
  });

  it('keeps its boxes in place relative to each other when turned', () => {
    const [back, side] = worldBoxes(item(1, 100, 100, desk, { rot: 90 }));
    expect(back).toMatchObject({ x0: 120, x1: 180, y0: 0, y1: 200 });
    expect(side).toMatchObject({ x0: 20, x1: 120, y0: 0, y1: 60 });
  });

  it('picks what stands in its gap, else the piece', () => {
    const items = [item(2, 150, 120, [chair]), item(1, 100, 80, desk)];
    expect(pieceAt(items, 150, 120)?.id).toBe(2);
    expect(pieceAt(items, 190, 150)?.id).toBe(1);
    expect(pieceAt(items, 300, 300)).toBeUndefined();
  });

  it('starts at its corner, heights kept', () => {
    expect(
      fromCorner([box(10, 10, 10, { x: 30, y: 20, z: 150 }), box(10, 10, 10, { x: 50, y: 25 })]),
    ).toMatchObject([
      { x: 0, y: 0, z: 150 },
      { x: 20, y: 5, z: 0 },
    ]);
  });
});

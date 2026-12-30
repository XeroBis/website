/** Room planner data, as the API sends it (data-model.md `tools`). Lengths in cm:
 * x to the right, y "down" the plan (depth), z up. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  d: number;
}

/** A door or window's place on a wall, given by the wall's line on the plan:
 * vertical (at x = `c`, from y = `at`) or not (at y = `c`, from x = `at`), `w` wide.
 * `n` points out of the room. */
interface WallOpening {
  vertical: boolean;
  c: number;
  n: -1 | 1;
  at: number;
  w: number;
}

export interface Door extends WallOpening {
  kind: 'door';
  opens: 'in' | 'out';
  /** Seen from inside the room, facing the door. */
  hinge: 'left' | 'right';
}

export interface Window extends WallOpening {
  kind: 'window';
  sill: number;
  h: number;
}

export type Opening = Door | Window;

/** One box of a piece, placed from the piece's own top-left corner (unrotated). */
export interface Box {
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: string;
}

export type Rotation = 0 | 90 | 180 | 270;

/** A piece placed in a layout; `x`, `y` is the centre of its footprint. */
export interface Item {
  id: number;
  name: string;
  x: number;
  y: number;
  z: number;
  rot: Rotation;
  boxes: Box[];
  furniture_id: number | null;
}

export interface LayoutName {
  id: number;
  name: string;
}

export interface Layout extends LayoutName {
  items: Item[];
  updated_at: string;
}

export interface Room {
  id: number;
  name: string;
  height: number;
  rects: Rect[];
  openings: Opening[];
  updated_at: string;
}

export interface RoomSummary extends Room {
  layouts: LayoutName[];
}

export interface RoomDetail extends Room {
  layouts: Layout[];
}

export interface LayoutInput {
  name: string;
  items: Item[];
}

export interface RoomInput {
  name: string;
  height: number;
  rects: Rect[];
  openings?: Opening[];
  layouts?: LayoutInput[];
}

export interface Furniture {
  id: number;
  name: string;
  boxes: Box[];
  updated_at: string;
}

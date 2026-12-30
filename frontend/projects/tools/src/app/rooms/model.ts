/** Room planner data, as the API sends it (data-model.md `tools`). Lengths in cm:
 * x to the right, y "down" the plan (depth), z up. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  d: number;
}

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
  layouts?: LayoutInput[];
}

export interface Furniture {
  id: number;
  name: string;
  boxes: Box[];
  updated_at: string;
}

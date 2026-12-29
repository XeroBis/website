import { Box, Item, LayoutInput, Rect, RoomDetail, RoomInput, Rotation } from './model';

/** One-box pieces to place in a click: i18n key under `rooms.preset.`, then width,
 * depth, height in cm and colour. */
export const PRESETS: readonly { key: string; size: [number, number, number]; color: string }[] = [
  { key: 'doubleBed', size: [160, 200, 50], color: '#7aa2f7' },
  { key: 'singleBed', size: [90, 190, 50], color: '#7aa2f7' },
  { key: 'sofa', size: [200, 90, 85], color: '#bb9af7' },
  { key: 'armchair', size: [80, 80, 85], color: '#bb9af7' },
  { key: 'desk', size: [120, 60, 75], color: '#e0af68' },
  { key: 'chair', size: [50, 50, 90], color: '#f7768e' },
  { key: 'diningTable', size: [140, 80, 75], color: '#e0af68' },
  { key: 'coffeeTable', size: [100, 50, 45], color: '#e0af68' },
  { key: 'wardrobe', size: [100, 60, 200], color: '#9ece6a' },
  { key: 'bookshelf', size: [80, 30, 180], color: '#73daca' },
  { key: 'nightstand', size: [45, 40, 55], color: '#c0caf5' },
  { key: 'tvStand', size: [150, 40, 50], color: '#565f89' },
  { key: 'box', size: [60, 60, 60], color: '#a9b1d6' },
];

export const oneBox = ([w, d, h]: [number, number, number], color: string): Box[] => [
  { x: 0, y: 0, z: 0, w, d, h, color },
];

/** A new room: one 400 × 350 cm rectangle under a 250 cm ceiling. */
export const NEW_ROOM: Omit<RoomInput, 'name'> = {
  height: 250,
  rects: [{ x: 0, y: 0, w: 400, d: 350 }],
};

// ── JSON files ──────────────────────────────────────────────────────────────

const FORMAT = 'alanbignon-room';

/** What "Export" downloads: the room and every layout, without ids. */
export function exportRoom(room: RoomDetail): string {
  const file = {
    format: FORMAT,
    version: 1,
    name: room.name,
    height: room.height,
    rects: room.rects,
    layouts: room.layouts.map((l) => ({ name: l.name, items: l.items })),
  };
  return JSON.stringify(file, null, 2);
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRect = (r: unknown): r is Rect => {
  const o = r as Rect;
  return !!o && [o.x, o.y, o.w, o.d].every(isNum);
};
const ROTATIONS: Rotation[] = [0, 90, 180, 270];

/** The prototype's piece: one box, with its own width, depth, height and colour. */
interface OldItem {
  id: number;
  name: string;
  x: number;
  y: number;
  z?: number;
  rot?: number;
  w: number;
  d: number;
  h: number;
  color: string;
}

function fromOldItem(o: OldItem, index: number): Item {
  return {
    id: isNum(o.id) ? o.id : index + 1,
    name: String(o.name ?? ''),
    x: o.x,
    y: o.y,
    z: isNum(o.z) ? o.z : 0,
    rot: ROTATIONS.includes(o.rot as Rotation) ? (o.rot as Rotation) : 0,
    boxes: oneBox([o.w, o.d, o.h], o.color),
    furniture_id: null,
  };
}

/** Reads an exported room, or a file from the standalone prototype (one layout).
 * Returns null when the file is neither; the server checks the details. `names`
 * are used where the file has none. */
export function parseRoomFile(
  text: string,
  names: { room: string; layout: string },
): RoomInput | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  if (data['format'] === FORMAT) {
    const rects = data['rects'];
    const layouts = data['layouts'];
    if (!isNum(data['height']) || !Array.isArray(rects) || !rects.every(isRect)) return null;
    if (!Array.isArray(layouts)) return null;
    return {
      name: typeof data['name'] === 'string' && data['name'].trim() ? data['name'] : names.room,
      height: data['height'],
      rects,
      layouts: layouts as LayoutInput[],
    };
  }

  // The prototype: { room: { h, rects } | { w, d, h }, items: [...] }.
  const room = data['room'] as { h?: unknown; w?: unknown; d?: unknown; rects?: unknown };
  const items = data['items'];
  if (!room || !isNum(room.h) || !Array.isArray(items)) return null;
  let rects: Rect[];
  if (Array.isArray(room.rects) && room.rects.every(isRect)) rects = room.rects;
  else if (isNum(room.w) && isNum(room.d)) rects = [{ x: 0, y: 0, w: room.w, d: room.d }];
  else return null;
  return {
    name: names.room,
    height: room.h,
    rects,
    layouts: [{ name: names.layout, items: (items as OldItem[]).map(fromOldItem) }],
  };
}

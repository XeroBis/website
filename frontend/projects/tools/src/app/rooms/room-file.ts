import { oneBox } from './defaults';
import { Item, LayoutInput, Opening, Rect, RoomDetail, RoomInput, Rotation } from './model';

const FORMAT = 'alanbignon-room';

/** A download's name, from what the user called the room or the piece. */
export function jsonName(name: string, fallback: string): string {
  return `${name.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-|-$/g, '') || fallback}.json`;
}

/** Whether parsed JSON looks like a room: exported here, or from the prototype. */
export function isRoomFile(data: Record<string, unknown> | null): boolean {
  return data?.['format'] === FORMAT || (!!data?.['room'] && Array.isArray(data['items']));
}

/** What "Export" downloads: the room and every layout, without ids. */
export function exportRoom(room: RoomDetail): string {
  const file = {
    format: FORMAT,
    version: 1,
    name: room.name,
    height: room.height,
    rects: room.rects,
    openings: room.openings,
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
    boxes: oneBox(o, o.color),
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
    // Files from before doors and windows have none.
    const openings = data['openings'] ?? [];
    if (!isNum(data['height']) || !Array.isArray(rects) || !rects.every(isRect)) return null;
    if (!Array.isArray(layouts) || !Array.isArray(openings)) return null;
    return {
      name: typeof data['name'] === 'string' && data['name'].trim() ? data['name'] : names.room,
      height: data['height'],
      rects,
      openings: openings as Opening[],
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

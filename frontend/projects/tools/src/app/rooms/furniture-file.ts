import { FurnitureInput } from './rooms-api';
import { isRoomFile } from './room-file';

const FORMAT = 'alanbignon-furniture';

/** What "Export" downloads from the catalogue: one piece or all of them, without ids. */
export function exportFurniture(pieces: FurnitureInput[]): string {
  const file = {
    format: FORMAT,
    version: 1,
    pieces: pieces.map(({ name, boxes }) => ({ name, boxes })),
  };
  return JSON.stringify(file, null, 2);
}

const isPiece = (p: unknown): p is FurnitureInput => {
  const o = p as FurnitureInput;
  return !!o && typeof o.name === 'string' && Array.isArray(o.boxes);
};

/** Reads an exported catalogue or piece; the server checks the details. Gives
 * 'room' for a room's file (imported from the room planner), null for any other. */
export function parseFurnitureFile(text: string): FurnitureInput[] | 'room' | null {
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (isRoomFile(data)) return 'room';
  const pieces = data?.['format'] === FORMAT ? data['pieces'] : null;
  if (!Array.isArray(pieces) || !pieces.length || !pieces.every(isPiece)) return null;
  return pieces.map(({ name, boxes }) => ({ name, boxes }));
}

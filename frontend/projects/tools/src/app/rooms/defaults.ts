import { Box, RoomInput } from './model';

/** Width, depth and height of a one-box piece, in cm. */
export interface PieceSize {
  w: number;
  d: number;
  h: number;
}

/** A new room: one 400 × 350 cm rectangle under a 250 cm ceiling. */
export const NEW_ROOM: Omit<RoomInput, 'name'> = {
  height: 250,
  rects: [{ x: 0, y: 0, w: 400, d: 350 }],
};

/** A new catalogue piece starts as one box of this size. */
export const NEW_PIECE_SIZE: PieceSize = { w: 100, d: 60, h: 75 };

/** Colours given to new catalogue pieces, in turn. */
export const PIECE_COLORS: readonly string[] = [
  '#7aa2f7',
  '#bb9af7',
  '#e0af68',
  '#f7768e',
  '#9ece6a',
  '#73daca',
  '#c0caf5',
  '#a9b1d6',
];

export const oneBox = ({ w, d, h }: PieceSize, color: string): Box[] => [
  { x: 0, y: 0, z: 0, w, d, h, color },
];

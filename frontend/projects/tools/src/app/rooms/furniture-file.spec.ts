import { exportFurniture, parseFurnitureFile } from './furniture-file';
import { Furniture } from './model';

const DESK: Furniture = {
  id: 5,
  name: 'Desk',
  boxes: [{ x: 0, y: 0, z: 0, w: 120, d: 60, h: 75, color: '#e0af68' }],
  updated_at: '2026-12-28T10:00:00Z',
};
const BED: Furniture = { ...DESK, id: 6, name: 'Bed' };

describe('furniture files', () => {
  it('reads back what it exports, without ids', () => {
    const text = exportFurniture([DESK, BED]);
    expect(text).not.toContain('"id"');
    expect(parseFurnitureFile(text)).toEqual([
      { name: 'Desk', boxes: DESK.boxes },
      { name: 'Bed', boxes: BED.boxes },
    ]);
  });

  it.each([
    { format: 'alanbignon-room', version: 1, name: 'A', height: 250, rects: [], layouts: [] },
    { room: { w: 400, d: 300, h: 250 }, items: [] },
  ])('recognises a room file %#', (file) => {
    expect(parseFurnitureFile(JSON.stringify(file))).toBe('room');
  });

  it.each([
    'not json',
    'null',
    '[]',
    '{"pieces": [{"name": "Desk", "boxes": []}]}',
    '{"format": "alanbignon-furniture"}',
    '{"format": "alanbignon-furniture", "pieces": []}',
    '{"format": "alanbignon-furniture", "pieces": [null]}',
    '{"format": "alanbignon-furniture", "pieces": [{"name": "Desk"}]}',
  ])('refuses %s', (text) => {
    expect(parseFurnitureFile(text)).toBeNull();
  });
});

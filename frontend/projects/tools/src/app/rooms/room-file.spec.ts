import { RoomDetail } from './model';
import { exportRoom, parseRoomFile } from './room-file';

const NAMES = { room: 'bedroom', layout: 'Agencement 1' };

const ROOM: RoomDetail = {
  id: 3,
  name: 'Bedroom',
  height: 250,
  rects: [{ x: 0, y: 0, w: 400, d: 350 }],
  openings: [
    { kind: 'door', vertical: false, c: 0, n: -1, at: 50, w: 80, opens: 'in', hinge: 'left' },
    { kind: 'window', vertical: true, c: 0, n: -1, at: 100, w: 120, sill: 90, h: 120 },
  ],
  updated_at: '2026-12-28T10:00:00Z',
  layouts: [
    {
      id: 7,
      name: 'Now',
      updated_at: '2026-12-28T10:00:00Z',
      items: [
        {
          id: 1,
          name: 'Desk',
          x: 100,
          y: 40,
          z: 0,
          rot: 180,
          boxes: [{ x: 0, y: 0, z: 0, w: 120, d: 60, h: 75, color: '#e0af68' }],
          furniture_id: null,
        },
      ],
    },
  ],
};

describe('room files', () => {
  it('reads back what it exports, without ids', () => {
    const text = exportRoom(ROOM);
    expect(text).not.toContain('"id": 3');
    expect(parseRoomFile(text, NAMES)).toEqual({
      name: 'Bedroom',
      height: 250,
      rects: ROOM.rects,
      openings: ROOM.openings,
      layouts: [{ name: 'Now', items: ROOM.layouts[0].items }],
    });
  });

  it('reads a file without doors and windows as having none', () => {
    const file = JSON.parse(exportRoom(ROOM));
    delete file.openings;
    expect(parseRoomFile(JSON.stringify(file), NAMES)?.openings).toEqual([]);
  });

  it('keeps pieces of several boxes', () => {
    const [desk] = ROOM.layouts[0].items;
    const boxes = [desk.boxes[0], { ...desk.boxes[0], y: 40, z: 75, d: 20, h: 40 }];
    const items = [{ ...desk, boxes, furniture_id: 5 }];
    const room = { ...ROOM, layouts: [{ ...ROOM.layouts[0], items }] };
    expect(parseRoomFile(exportRoom(room), NAMES)?.layouts?.[0].items).toEqual(items);
  });

  it('reads the prototype, a rectangle or several, as one layout', () => {
    const old = {
      room: { w: 400, d: 350, h: 240 },
      items: [
        { id: 2, name: 'Bed', w: 160, d: 200, h: 50, x: 100, y: 120, rot: 90, color: '#7aa2f7' },
      ],
    };
    expect(parseRoomFile(JSON.stringify(old), NAMES)).toEqual({
      name: 'bedroom',
      height: 240,
      rects: [{ x: 0, y: 0, w: 400, d: 350 }],
      layouts: [
        {
          name: 'Agencement 1',
          items: [
            {
              id: 2,
              name: 'Bed',
              x: 100,
              y: 120,
              z: 0,
              rot: 90,
              boxes: [{ x: 0, y: 0, z: 0, w: 160, d: 200, h: 50, color: '#7aa2f7' }],
              furniture_id: null,
            },
          ],
        },
      ],
    });
    const rects = [
      { x: 0, y: 0, w: 400, d: 350 },
      { x: 400, y: 150, w: 220, d: 200 },
    ];
    expect(
      parseRoomFile(JSON.stringify({ room: { h: 250, rects }, items: [] }), NAMES)?.rects,
    ).toEqual(rects);
  });

  it('refuses anything else', () => {
    expect(parseRoomFile('not json', NAMES)).toBeNull();
    expect(parseRoomFile('[]', NAMES)).toBeNull();
    expect(parseRoomFile('{"room": {"h": 250}, "items": []}', NAMES)).toBeNull();
    expect(parseRoomFile('{"format": "alanbignon-room", "height": 250}', NAMES)).toBeNull();
  });
});

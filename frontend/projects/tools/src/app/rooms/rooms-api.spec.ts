import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { setup } from '../testing';
import { RoomsApi } from './rooms-api';

describe('RoomsApi', () => {
  let http: HttpTestingController;
  let api: RoomsApi;

  beforeEach(() => {
    ({ http } = setup());
    api = TestBed.inject(RoomsApi);
  });

  afterEach(() => {
    http.match('/api/auth/me');
    http.verify();
  });

  it('calls the room planner routes', async () => {
    const calls: [Promise<unknown>, string, string, unknown][] = [
      [api.rooms(), 'GET', '/api/tools/rooms', null],
      [api.room(3), 'GET', '/api/tools/rooms/3', null],
      [
        api.createRoom({ name: 'A', height: 250, rects: [] }),
        'POST',
        '/api/tools/rooms',
        { name: 'A', height: 250, rects: [] },
      ],
      [api.updateRoom(3, { height: 240 }), 'PATCH', '/api/tools/rooms/3', { height: 240 }],
      [api.duplicateRoom(3), 'POST', '/api/tools/rooms/3/duplicate', null],
      [api.deleteRoom(3), 'DELETE', '/api/tools/rooms/3', null],
      [
        api.createLayout(3, { name: 'B', items: [] }),
        'POST',
        '/api/tools/rooms/3/layouts',
        { name: 'B', items: [] },
      ],
      [
        api.updateLayout(3, 7, { name: 'C' }),
        'PATCH',
        '/api/tools/rooms/3/layouts/7',
        { name: 'C' },
      ],
      [api.deleteLayout(3, 7), 'DELETE', '/api/tools/rooms/3/layouts/7', null],
      [api.furniture(), 'GET', '/api/tools/furniture', null],
      [
        api.createFurniture({ name: 'D', boxes: [] }),
        'POST',
        '/api/tools/furniture',
        { name: 'D', boxes: [] },
      ],
      [
        api.importFurniture([{ name: 'D', boxes: [] }]),
        'POST',
        '/api/tools/furniture/import',
        { pieces: [{ name: 'D', boxes: [] }] },
      ],
      [api.updateFurniture(5, { name: 'E' }), 'PATCH', '/api/tools/furniture/5', { name: 'E' }],
      [api.deleteFurniture(5), 'DELETE', '/api/tools/furniture/5', null],
    ];
    for (const [promise, method, url, body] of calls) {
      const req = http.expectOne({ method, url });
      expect(req.request.body).toEqual(body);
      req.flush({});
      await promise;
    }
  });
});

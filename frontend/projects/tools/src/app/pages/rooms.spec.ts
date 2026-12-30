import { HttpTestingController } from '@angular/common/http/testing';
import { Component, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { Furniture, Item, Opening, RoomDetail, RoomSummary } from '../rooms/model';
import { RoomPlan } from '../rooms/plan';
import { Saver } from '../rooms/saver';
import { RoomScene } from '../rooms/scene';
import { catchDownloads, click, fileOf, pick, settle, setup, text } from '../testing';
import { Rooms } from './rooms';

// Specs have no canvas nor WebGL: the two views are stand-ins with the same API.
@Component({ selector: 'ab-room-plan', template: '' })
class FakePlan {
  readonly rects = input<unknown>();
  readonly geometry = input<unknown>();
  readonly items = input<Item[]>([]);
  readonly mode = input<unknown>();
  readonly selectedId = input<unknown>();
  readonly selectedRect = input<unknown>();
  readonly collisions = input<unknown>();
  readonly openings = input<unknown>();
  readonly selectedOpening = input<unknown>();
  readonly warned = input<unknown>();
  readonly selectItem = output<number | null>();
  readonly moveItem = output<{ id: number; x: number; y: number }>();
  readonly dropItem = output<number>();
  readonly selectRect = output<number>();
  readonly changeRect = output<unknown>();
  readonly selectOpening = output<number>();
  readonly changeOpening = output<{ index: number; opening: Opening }>();
}

@Component({ selector: 'ab-room-scene', template: '' })
class FakeScene {
  readonly geometry = input<unknown>();
  readonly height = input<unknown>();
  readonly items = input<unknown>();
  readonly selectedId = input<unknown>();
  readonly collisions = input<unknown>();
  readonly openings = input<unknown>();
  readonly warned = input<unknown>();
  readonly roomId = input<unknown>();
  readonly selectItem = output<number | null>();
  frame(): void {}
}

const DESK: Item = {
  id: 1,
  name: 'Bureau',
  x: 100,
  y: 100,
  z: 0,
  rot: 0,
  boxes: [{ x: 0, y: 0, z: 0, w: 120, d: 60, h: 75, color: '#e0af68' }],
  furniture_id: null,
};

const ROOM: RoomDetail = {
  id: 3,
  name: 'Chambre',
  height: 250,
  rects: [{ x: 0, y: 0, w: 400, d: 350 }],
  openings: [],
  updated_at: '2026-12-28T10:00:00Z',
  layouts: [{ id: 7, name: 'Agencement 1', items: [DESK], updated_at: '2026-12-28T10:00:00Z' }],
};
const SUMMARY: RoomSummary = { ...ROOM, layouts: [{ id: 7, name: 'Agencement 1' }] };

const TABLE: Furniture = {
  id: 5,
  name: 'Table',
  boxes: [
    { x: 0, y: 0, z: 70, w: 120, d: 80, h: 5, color: '#aa7744' },
    { x: 0, y: 0, z: 0, w: 5, d: 80, h: 70, color: '#333333' },
  ],
  updated_at: '',
};

describe('Rooms', () => {
  let fixture: ComponentFixture<Rooms>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  async function start(rooms: RoomSummary[], open: string | undefined = undefined) {
    TestBed.overrideComponent(Rooms, {
      remove: { imports: [RoomPlan, RoomScene] },
      add: { imports: [FakePlan, FakeScene] },
    });
    ({ http } = setup());
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(Rooms);
    el = fixture.nativeElement;
    if (open) fixture.componentRef.setInput('room', open);
    http.expectOne('/api/tools/rooms').flush(rooms);
    http.expectOne('/api/tools/furniture').flush([TABLE]);
    await settle(fixture);
  }

  async function openRoom() {
    await start([SUMMARY], '3');
    http.expectOne('/api/tools/rooms/3').flush(ROOM);
    await settle(fixture);
  }

  /** Saves what the page waits to save now, instead of after the delay. */
  const saver = () => (fixture.componentInstance as unknown as { saver: Saver }).saver;

  afterEach(() => {
    http.match('/api/auth/me');
    http.verify();
    vi.restoreAllMocks();
  });

  it('offers to create a first room, named in the user language', async () => {
    await start([]);
    expect(text(el.querySelector('.rooms-empty'))).toContain('Aucune pièce');
    click(el, 'Nouvelle pièce');
    await settle(fixture);
    const req = http.expectOne({ method: 'POST', url: '/api/tools/rooms' });
    expect(req.request.body).toEqual({
      name: 'Pièce 1',
      height: 250,
      rects: [{ x: 0, y: 0, w: 400, d: 350 }],
      layouts: [{ name: 'Agencement 1', items: [] }],
    });
    req.flush({ ...ROOM, layouts: [{ ...ROOM.layouts[0], items: [] }] });
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/rooms'], {
      queryParams: { room: 3 },
      replaceUrl: false,
    });
    expect(text(el.querySelector('.layout-tab.on'))).toBe('Agencement 1');
  });

  it('opens the last changed room when the URL names none', async () => {
    await start([SUMMARY]);
    expect(navigate).toHaveBeenCalledWith(['/rooms'], {
      queryParams: { room: 3 },
      replaceUrl: true,
    });
  });

  it('shows the open room, its layouts and its pieces', async () => {
    await openRoom();
    expect(el.querySelector<HTMLInputElement>('.rooms-bar input')!.value).toBe('Chambre');
    expect(text(el.querySelector('.layout-tab.on'))).toBe('Agencement 1');
    expect([...el.querySelectorAll('.piece-name')].map(text)).toEqual(['Bureau']);
    expect(text(el.querySelector('#room-shape + .hint'))).toContain('Sol 14.00 m²');
  });

  const fold = () => el.querySelector<HTMLButtonElement>('.fold')!;
  const unfolded = () => {
    const shown = !el.querySelector<HTMLElement>('#room-shape')!.hidden;
    expect(fold().getAttribute('aria-expanded')).toBe(String(shown));
    return shown;
  };

  it('folds the room shape by hand, and keeps its warnings in view', async () => {
    await openRoom();
    expect(unfolded()).toBe(true);
    fold().click();
    await settle(fixture);
    expect(unfolded()).toBe(false);
    expect(text(el.querySelector('#room-shape + .hint'))).toContain('Sol 14.00 m²');
    fold().click();
    await settle(fixture);
    expect(unfolded()).toBe(true);
  });

  it('folds the room shape when working on furniture, unfolds it to draw the room', async () => {
    await openRoom();
    click(el, '.piece-list .piece');
    await settle(fixture);
    expect(unfolded()).toBe(false);

    plan().selectRect.emit(0);
    await settle(fixture);
    expect(unfolded()).toBe(true);
    click(el, 'Placer');
    await settle(fixture);
    expect(unfolded()).toBe(false);

    click(el, 'Forme de la pièce');
    await settle(fixture);
    expect(unfolded()).toBe(true);
    click(el, 'Meubles');
    await settle(fixture);
    expect(unfolded()).toBe(false);
    saver().cancel();
  });

  it('places a copy of a catalogue piece, which turns and goes as one', async () => {
    await openRoom();
    click(el, 'Placer');
    await settle(fixture);
    expect(text(el.querySelector('.piece-editor'))).toContain('120 × 80 × 75 cm');
    // Name, centre and height off the floor: no size nor colour fields.
    expect(el.querySelectorAll('.piece-editor input')).toHaveLength(4);
    click(el, 'Tourner de 90°');
    await settle(fixture);
    expect(text(el.querySelector('.save-state'))).toBe('Enregistrement…');

    const saved = saver().flush();
    const req = http.expectOne({ method: 'PATCH', url: '/api/tools/rooms/3/layouts/7' });
    expect(req.request.body.items[1]).toEqual({
      id: 2,
      name: 'Table',
      x: 200,
      y: 175,
      z: 0,
      rot: 90,
      boxes: TABLE.boxes,
      furniture_id: 5,
    });
    req.flush(ROOM.layouts[0]);
    await saved;
    await settle(fixture);
    expect(text(el.querySelector('.save-state'))).toBe('Enregistré');

    click(el, 'Retirer');
    await settle(fixture);
    expect([...el.querySelectorAll('.piece-name')].map(text)).toEqual(['Bureau']);
    saver().cancel();
  });

  it('edits the selected piece and keeps it on the floor when moved', async () => {
    await openRoom();
    click(el, '.piece');
    await settle(fixture);
    const plan = fixture.debugElement.query((d) => d.componentInstance instanceof FakePlan)
      .componentInstance as FakePlan;
    plan.moveItem.emit({ id: 1, x: -500, y: 100 });
    click(el, 'Tourner de 90°');
    await settle(fixture);
    const fields = el.querySelectorAll<HTMLInputElement>('.piece-editor .trio input');
    // Size, then the centre (stopped against the left wall: half its width), then colour.
    expect([...fields].map((f) => f.value)).toEqual([
      '120',
      '60',
      '75',
      '60',
      '100',
      '0',
      '#e0af68',
    ]);

    saver().flush();
    const req = http.expectOne({ method: 'PATCH', url: '/api/tools/rooms/3/layouts/7' });
    expect(req.request.body.items[0]).toMatchObject({ x: 60, y: 100, rot: 90 });
    req.flush(ROOM.layouts[0]);
  });

  it('stands a dropped piece on the one under it, and back on the floor', async () => {
    const lamp: Item = {
      ...DESK,
      id: 2,
      name: 'Lampe',
      x: 300,
      y: 300,
      boxes: [{ ...DESK.boxes[0], w: 20, d: 20, h: 40 }],
    };
    await start([SUMMARY], '3');
    const layouts = [{ ...ROOM.layouts[0], items: [DESK, lamp] }];
    http.expectOne('/api/tools/rooms/3').flush({ ...ROOM, layouts });
    await settle(fixture);
    const plan = fixture.debugElement.query((d) => d.componentInstance instanceof FakePlan)
      .componentInstance as FakePlan;
    const heights = () => plan.items().map((i) => i.z);

    plan.moveItem.emit({ id: 2, x: 100, y: 100 });
    plan.dropItem.emit(2);
    await settle(fixture);
    expect(heights()).toEqual([0, 75]);

    // The desk leaves alone: the lamp keeps its height.
    plan.moveItem.emit({ id: 1, x: 300, y: 200 });
    plan.dropItem.emit(1);
    await settle(fixture);
    expect(heights()).toEqual([0, 75]);

    plan.moveItem.emit({ id: 2, x: 105, y: 100 });
    plan.dropItem.emit(2);
    await settle(fixture);
    expect(heights()).toEqual([0, 0]);
    saver().cancel();
  });

  it('saves the room shape and height', async () => {
    await openRoom();
    const height = [...el.querySelectorAll<HTMLInputElement>('.rooms-side input')].find(
      (i) => i.min === '50',
    )!;
    height.value = '240';
    height.dispatchEvent(new Event('change'));
    click(el, 'Ajouter un rectangle');
    await settle(fixture);
    saver().flush();
    const req = http.expectOne({ method: 'PATCH', url: '/api/tools/rooms/3' });
    expect(req.request.body).toEqual({
      name: 'Chambre',
      height: 240,
      rects: [
        { x: 0, y: 0, w: 400, d: 350 },
        { x: 400, y: 0, w: 150, d: 150 },
      ],
      openings: [],
    });
    req.flush(ROOM);
  });

  const openingList = () => [...el.querySelectorAll('ab-openings-editor .piece')].map(text);
  const field = (label: string) =>
    [...el.querySelectorAll<HTMLElement>('ab-openings-editor .field')]
      .find((f) => text(f.querySelector('span')) === label)!
      .querySelector<HTMLInputElement>('input, select')!;
  const type = async (label: string, value: string) => {
    field(label).value = value;
    field(label).dispatchEvent(new Event('change'));
    await settle(fixture);
  };
  const plan = () =>
    fixture.debugElement.query((d) => d.componentInstance instanceof FakePlan)
      .componentInstance as FakePlan;

  it('adds a door and a window, edits them within their wall and saves them', async () => {
    await openRoom();
    click(el, 'Ajouter une porte');
    await settle(fixture);
    expect(plan().mode()).toBe('room');
    expect(openingList()).toEqual(['Porte · 80 cm · Mur du haut']);
    await type('Largeur', '900');
    expect(field('Largeur').value).toBe('400');
    await type('Largeur', '90');
    await type('Depuis la gauche', '10');
    await type("Gonds (vus de l'intérieur)", 'right');

    click(el, 'Ajouter une fenêtre');
    await settle(fixture);
    await type("Hauteur d'allège", '500');
    expect(field("Hauteur d'allège").value).toBe('130');

    saver().flush();
    const req = http.expectOne({ method: 'PATCH', url: '/api/tools/rooms/3' });
    expect(req.request.body.openings).toEqual([
      { kind: 'door', vertical: false, c: 0, n: -1, at: 10, w: 90, opens: 'in', hinge: 'right' },
      { kind: 'window', vertical: false, c: 0, n: -1, at: 140, w: 120, sill: 130, h: 120 },
    ]);
    req.flush(ROOM);
    click(el, 'Retirer');
    await settle(fixture);
    expect(openingList()).toHaveLength(1);
    saver().cancel();
  });

  it('flags a piece in front of a door, in every layout, not one under a window', async () => {
    const place = { vertical: false, c: 0, n: -1 as const, w: 100 };
    const window: Opening = { kind: 'window', ...place, at: 50, sill: 90, h: 120 };
    const door: Opening = { kind: 'door', ...place, at: 50, opens: 'in', hinge: 'left' };
    const flags = () =>
      [...el.querySelectorAll('.piece .flag')].map((f) => f.getAttribute('title'));
    await start([SUMMARY], '3');
    http.expectOne('/api/tools/rooms/3').flush({ ...ROOM, openings: [window] });
    await settle(fixture);
    expect(flags()).toEqual([]);

    plan().changeOpening.emit({ index: 0, opening: door });
    await settle(fixture);
    expect(flags()).toEqual(['Gêne une porte']);
    expect(plan().warned()).toEqual(new Set([1]));
    expect(text(el.querySelector('.rooms-side'))).toContain('1 devant une porte');
    saver().cancel();
  });

  it('flags an opening whose wall is gone, and moves it to another', async () => {
    const window: Opening = {
      kind: 'window',
      vertical: false,
      c: 0,
      n: -1,
      at: 250,
      w: 120,
      sill: 90,
      h: 120,
    };
    await start([SUMMARY], '3');
    http.expectOne('/api/tools/rooms/3').flush({ ...ROOM, openings: [window] });
    await settle(fixture);
    plan().changeRect.emit({ index: 0, rect: { x: 0, y: 0, w: 300, d: 350 } });
    await settle(fixture);
    expect(openingList()).toEqual(['Fenêtre · 120 cm · Sans mur !']);

    click(el, 'ab-openings-editor .piece');
    await settle(fixture);
    // The left wall: 350 cm, listed before the right one.
    const walls = [...field('Mur').querySelectorAll('option')].map(text);
    const left = walls.indexOf('Mur de gauche (350 cm)');
    await type('Mur', field('Mur').querySelectorAll('option')[left].value);
    expect(openingList()).toEqual(['Fenêtre · 120 cm · Mur de gauche']);
    expect(field('Depuis le haut').value).toBe('115');
    saver().cancel();
  });

  it('keeps the ceiling above the windows', async () => {
    await openRoom();
    click(el, 'Ajouter une fenêtre');
    await settle(fixture);
    const height = el.querySelector<HTMLInputElement>('.rooms-side input[max="1000"]')!;
    height.value = '200';
    height.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(height.value).toBe('250');
    expect(text(el.querySelector('.notice'))).toContain('Une fenêtre monte à 210 cm');
    saver().cancel();
  });

  it('adds a layout, and deletes one only when another is left', async () => {
    await openRoom();
    const remove = [...el.querySelectorAll<HTMLButtonElement>('.layout-bar .btn-small')].find(
      (b) => text(b) === "Supprimer l'agencement",
    )!;
    expect(remove.disabled).toBe(true);

    click(el, 'Nouvel agencement');
    await settle(fixture);
    const req = http.expectOne({ method: 'POST', url: '/api/tools/rooms/3/layouts' });
    expect(req.request.body).toEqual({ name: 'Agencement 2', items: [] });
    req.flush({ id: 8, name: 'Agencement 2', items: [], updated_at: '' });
    await settle(fixture);
    expect(text(el.querySelector('.layout-tab.on'))).toBe('Agencement 2');
    expect(el.querySelectorAll('.piece-name')).toHaveLength(0);

    click(el, "Supprimer l'agencement");
    await settle(fixture);
    click(el, 'Supprimer ?');
    await settle(fixture);
    http.expectOne({ method: 'DELETE', url: '/api/tools/rooms/3/layouts/8' }).flush(null);
    await settle(fixture);
    expect([...el.querySelectorAll('.layout-tab')].map(text)).toEqual(['Agencement 1']);
  });

  it('deletes the room after asking', async () => {
    await openRoom();
    click(el, 'Supprimer cette pièce');
    await settle(fixture);
    click(el, 'Supprimer ?');
    await settle(fixture);
    http.expectOne({ method: 'DELETE', url: '/api/tools/rooms/3' }).flush(null);
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/rooms'], { replaceUrl: true });
    expect(el.querySelector('.rooms-empty')).not.toBeNull();
  });

  it('exports the room and refuses a file that is not one', async () => {
    await openRoom();
    const downloads = catchDownloads();
    click(el, 'Exporter');
    expect(downloads.map((d) => d.name)).toEqual(['Chambre.json']);
    expect(JSON.parse(await downloads[0].blob.text())).toMatchObject({
      name: 'Chambre',
      height: 250,
    });

    pick(el, [fileOf('{"hello": 1}', 'x.json', 'application/json')]);
    await settle(fixture);
    expect(text(el.querySelector('.notice'))).toContain("Ce fichier n'est pas une pièce");
  });

  it("shows the server's reason when a change is refused", async () => {
    await openRoom();
    click(el, 'Dupliquer');
    await settle(fixture);
    http
      .expectOne({ method: 'POST', url: '/api/tools/rooms/3/duplicate' })
      .flush({ detail: 'At most 50 rooms' }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(text(el.querySelector('.notice'))).toContain('At most 50 rooms');
  });
});

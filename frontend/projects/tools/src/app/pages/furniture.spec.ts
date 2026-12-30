import { HttpTestingController } from '@angular/common/http/testing';
import { Component, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { exportFurniture } from '../rooms/furniture-file';
import { Furniture, Item } from '../rooms/model';
import { RoomScene } from '../rooms/scene';
import { catchDownloads, click, fileOf, pick, settle, setup, text } from '../testing';
import { FurnitureCatalogue } from './furniture';

// Specs have no WebGL: a stand-in with the same API.
@Component({ selector: 'ab-room-scene', template: '' })
class FakeScene {
  readonly geometry = input<unknown>();
  readonly height = input<unknown>();
  readonly items = input<Item[]>([]);
  readonly selectedId = input<unknown>();
  readonly walls = input<unknown>();
  readonly roomId = input<unknown>();
  readonly selectItem = output<number | null>();
  frame(): void {}
}

const API = '/api/tools/furniture';
const DESK: Furniture = {
  id: 5,
  name: 'Bureau',
  boxes: [{ x: 0, y: 0, z: 0, w: 120, d: 60, h: 75, color: '#e0af68' }],
  updated_at: '',
};
const BED: Furniture = {
  id: 6,
  name: 'Lit',
  boxes: [{ x: 0, y: 0, z: 0, w: 160, d: 200, h: 45, color: '#7aa2f7' }],
  updated_at: '',
};

describe('FurnitureCatalogue', () => {
  let fixture: ComponentFixture<FurnitureCatalogue>;
  let el: HTMLElement;
  let http: HttpTestingController;

  async function start(pieces: Furniture[]) {
    TestBed.overrideComponent(FurnitureCatalogue, {
      remove: { imports: [RoomScene] },
      add: { imports: [FakeScene] },
    });
    ({ http } = setup());
    fixture = TestBed.createComponent(FurnitureCatalogue);
    el = fixture.nativeElement;
    http.expectOne(API).flush(pieces);
    await settle(fixture);
  }

  const scene = () =>
    fixture.debugElement.query((d) => d.componentInstance instanceof FakeScene)
      .componentInstance as FakeScene;
  const cards = () => [...el.querySelectorAll('.box-card')];
  const names = () => [...el.querySelectorAll('.piece-name')].map(text);
  /** A box's fields: width, depth, height, X, Y, off the floor. */
  const fields = (card: number) => [
    ...cards()[card].querySelectorAll<HTMLInputElement>('input[type=number]'),
  ];

  async function type(field: HTMLInputElement, value: string) {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
  }

  /** Leaves the page, which saves what is waiting, and gives the request made. */
  async function saved(id = 5) {
    const left = fixture.componentInstance.leave();
    const req = http.expectOne({ method: 'PATCH', url: `${API}/${id}` });
    req.flush({});
    expect(await left).toBe(true);
    return req.request.body;
  }

  afterEach(() => {
    http.match('/api/auth/me');
    http.verify();
  });

  it('creates a first piece, one box to start with', async () => {
    await start([]);
    expect(text(el.querySelector('.empty'))).toContain('Aucun meuble');
    click(el, 'Nouveau meuble');
    const req = http.expectOne({ method: 'POST', url: API });
    expect(req.request.body).toEqual({
      name: 'Meuble 1',
      boxes: [{ x: 0, y: 0, z: 0, w: 100, d: 60, h: 75, color: '#7aa2f7' }],
    });
    req.flush({ ...req.request.body, id: 9, updated_at: '' });
    await settle(fixture);
    expect(names()).toEqual(['Meuble 1']);
    expect(cards()).toHaveLength(1);
  });

  it('adds, edits and removes boxes, the preview following', async () => {
    await start([DESK]);
    click(el, 'Ajouter un bloc');
    await settle(fixture);
    expect(fields(1).map((f) => f.value)).toEqual(['40', '40', '40', '120', '0', '0']);
    expect(scene().selectedId()).toBe(1);

    await type(fields(1)[5], '75');
    await type(fields(1)[3], '0');
    expect(scene().items()[1]).toMatchObject({ x: 20, y: 20, z: 75 });
    expect(await saved()).toEqual({
      name: 'Bureau',
      boxes: [DESK.boxes[0], { x: 0, y: 0, z: 75, w: 40, d: 40, h: 40, color: '#e0af68' }],
    });

    click(el, 'Retirer le bloc 1');
    await settle(fixture);
    expect(scene().items()).toHaveLength(1);
    expect(el.querySelector<HTMLButtonElement>('.box-head .danger')!.disabled).toBe(true);
    expect((await saved()).boxes).toHaveLength(1);
  });

  it('saves from the corner of the boxes, so the footprint has no empty strip', async () => {
    await start([DESK]);
    await type(fields(0)[3], '30');
    expect(fields(0)[3].value).toBe('30');
    expect((await saved()).boxes[0].x).toBe(0);
  });

  it.each([
    [0, '0.5', 'Chaque dimension va de 1 à 10 000 cm.'],
    [2, '', 'Chaque dimension va de 1 à 10 000 cm.'],
    [3, '-1', 'X, Y et la hauteur du sol vont de 0 à 10 000 cm.'],
  ])('keeps the last valid piece when field %i is "%s"', async (index, value, note) => {
    await start([DESK]);
    await type(fields(0)[index], value);
    expect(text(el.querySelector('.box-card .add-note'))).toBe(note);
    expect(scene().items()[0].boxes).toEqual(DESK.boxes);
    // Nothing to save.
    await fixture.componentInstance.leave();
  });

  it('renames, and refuses an empty name or one over 100 characters', async () => {
    await start([DESK]);
    const name = el.querySelector<HTMLInputElement>('ab-piece-form input')!;
    await type(name, '  ');
    expect(text(el.querySelector('#piece-name-note'))).toBe('Donnez un nom au meuble.');
    await type(name, 'a'.repeat(101));
    expect(text(el.querySelector('#piece-name-note'))).toBe('100 caractères au maximum.');
    expect(names()).toEqual(['Bureau']);
    await type(name, ' Établi ');
    expect(names()).toEqual(['Établi']);
    expect((await saved()).name).toBe('Établi');
  });

  it('stops at 50 boxes', async () => {
    await start([{ ...DESK, boxes: Array.from({ length: 49 }, () => DESK.boxes[0]) }]);
    click(el, 'Dupliquer le bloc 1');
    await settle(fixture);
    expect(cards()).toHaveLength(50);
    const add = [...el.querySelectorAll<HTMLButtonElement>('.btn-small')].find(
      (b) => text(b) === 'Ajouter un bloc',
    )!;
    expect(add.disabled).toBe(true);
    expect((await saved()).boxes).toHaveLength(50);
  });

  it('duplicates the open piece and opens the copy', async () => {
    await start([BED, DESK]);
    click(el, '.furniture-list li:last-child .piece');
    await settle(fixture);
    click(el, 'Dupliquer');
    const req = http.expectOne({ method: 'POST', url: API });
    expect(req.request.body).toEqual({ name: 'Bureau (copie)', boxes: DESK.boxes });
    req.flush({ ...req.request.body, id: 7, updated_at: '' });
    await settle(fixture);
    expect(names()).toEqual(['Lit', 'Bureau', 'Bureau (copie)']);
    expect(el.querySelector<HTMLInputElement>('ab-piece-form input')!.value).toBe('Bureau (copie)');
  });

  it("shows the server's reason past 100 pieces", async () => {
    await start([DESK]);
    click(el, 'Nouveau meuble');
    http
      .expectOne({ method: 'POST', url: API })
      .flush(
        { detail: 'At most 100 pieces of furniture' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle(fixture);
    expect(text(el.querySelector('.notice'))).toContain('At most 100 pieces of furniture');
  });

  it('deletes only once the dialog is confirmed', async () => {
    await start([BED, DESK]);
    click(el, 'Supprimer');
    await settle(fixture);
    expect(text(el.querySelector('dialog h2'))).toBe('Supprimer « Lit » ?');
    click(el, 'Annuler');
    await settle(fixture);
    expect(el.querySelector('dialog')).toBeNull();

    click(el, 'Supprimer');
    await settle(fixture);
    el.querySelector<HTMLButtonElement>('dialog .danger')!.click();
    await settle(fixture);
    http.expectOne({ method: 'DELETE', url: `${API}/6` }).flush(null);
    await settle(fixture);
    expect(names()).toEqual(['Bureau']);
  });

  it('exports the open piece, or the whole catalogue, with the last edits', async () => {
    const downloads = catchDownloads();
    await start([BED, DESK]);
    await type(el.querySelector<HTMLInputElement>('ab-piece-form input')!, 'Lit / mezzanine');
    click(el, 'Exporter');
    click(el, 'Tout exporter');
    expect(downloads.map((d) => d.name)).toEqual([
      'Lit-mezzanine.json',
      'Catalogue-de-meubles.json',
    ]);
    const bed = { name: 'Lit / mezzanine', boxes: BED.boxes };
    const [one, all] = await Promise.all(downloads.map((d) => d.blob.text()));
    expect(JSON.parse(one).pieces).toEqual([bed]);
    expect(JSON.parse(all).pieces).toEqual([bed, { name: 'Bureau', boxes: DESK.boxes }]);
    await saved(6);
  });

  const furnitureFile = (...pieces: Furniture[]) =>
    fileOf(exportFurniture(pieces), 'meubles.json', 'application/json');

  it.each([[[]], [[DESK]]])('imports every piece and opens the first one added', async (before) => {
    await start(before);
    pick(el, [furnitureFile(BED, DESK)]);
    await settle(fixture);
    const req = http.expectOne({ method: 'POST', url: `${API}/import` });
    expect(req.request.body).toEqual({
      pieces: [
        { name: 'Lit', boxes: BED.boxes },
        { name: 'Bureau', boxes: DESK.boxes },
      ],
    });
    req.flush([
      { ...BED, id: 20 },
      { ...DESK, id: 21 },
    ]);
    await settle(fixture);
    expect(names()).toEqual([...before.map((p) => p.name), 'Lit', 'Bureau']);
    expect(text(el.querySelector('.piece.on .piece-name'))).toBe('Lit');
  });

  it("adds nothing and shows the server's reason when an import is refused", async () => {
    await start([DESK]);
    pick(el, [furnitureFile(BED)]);
    await settle(fixture);
    http
      .expectOne({ method: 'POST', url: `${API}/import` })
      .flush(
        { detail: 'At most 100 pieces of furniture' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle(fixture);
    expect(text(el.querySelector('.notice'))).toContain('At most 100 pieces of furniture');
    expect(names()).toEqual(['Bureau']);
  });

  it.each([
    ['{"room": {"w": 400, "d": 300, "h": 250}, "items": []}', 'Ce fichier est une pièce.'],
    ['{}', "Ce fichier n'est pas un meuble"],
  ])('refuses %s without sending anything', async (content, message) => {
    await start([DESK]);
    pick(el, [fileOf(content, 'x.json', 'application/json')]);
    await settle(fixture);
    expect(text(el.querySelector('.notice'))).toContain(message);
  });

  it('opens the fields of a box clicked in the preview', async () => {
    await start([{ ...DESK, boxes: [DESK.boxes[0], DESK.boxes[0]] }]);
    scene().selectItem.emit(1);
    await settle(fixture);
    expect(cards().map((c) => c.classList.contains('on'))).toEqual([false, true]);
  });
});

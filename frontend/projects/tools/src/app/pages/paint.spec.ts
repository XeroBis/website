import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { Paint, Recipe } from '../paint/paint-api';
import { PhotoSampler } from '../paint/photo';
import { click, fileOf, pick, settle, setup, text } from '../testing';
import { PaintMixer } from './paint';

const PAINTS: Paint[] = [
  { id: 1, name: 'Blue', color: '#1b3a8c', in_search: true },
  { id: 2, name: 'Red', color: '#c62828', in_search: true },
  { id: 3, name: 'Yellow', color: '#f5c400', in_search: true },
  { id: 4, name: 'White', color: '#ffffff', in_search: true },
  { id: 5, name: 'Black', color: '#1a1a1a', in_search: true },
];

const RECIPE: Recipe = {
  id: 9,
  name: 'Sage',
  target: '#8a9a5b',
  result: '#879b5e',
  distance: 1.8,
  drops: [
    { name: 'Yellow', color: '#f5c400', drops: 3 },
    { name: 'Blue', color: '#1b3a8c', drops: 1 },
  ],
  created_at: '2026-11-22T10:00:00Z',
};

describe('PaintMixer', () => {
  let fixture: ComponentFixture<PaintMixer>;
  let el: HTMLElement;
  let http: HttpTestingController;
  const sampler = { sample: vi.fn(() => '#f5c400') };

  beforeEach(async () => {
    ({ http } = setup([], [{ provide: PhotoSampler, useValue: sampler }]));
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:photo'), revokeObjectURL: vi.fn() });
    fixture = TestBed.createComponent(PaintMixer);
    el = fixture.nativeElement;
    http.expectOne('/api/tools/paints').flush(PAINTS);
    http.expectOne('/api/tools/recipes').flush([RECIPE]);
    await settle(fixture);
  });

  afterEach(() => {
    // The header's session check isn't this page's business.
    http.match('/api/auth/me');
    http.verify();
    vi.restoreAllMocks();
  });

  const hexField = () => el.querySelector<HTMLInputElement>('.hex-input')!;
  const setHex = async (value: string) => {
    hexField().value = value;
    hexField().dispatchEvent(new Event('change'));
    await settle(fixture);
  };
  const findButton = () =>
    [...el.querySelectorAll<HTMLButtonElement>('.results-head button')].find(
      (b) => text(b) === 'Trouver les mélanges',
    )!;
  const runSearch = async () => {
    findButton().click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await settle(fixture);
  };
  const results = () => [...el.querySelectorAll('.results-panel .mix')];

  it('lists the paints and saved recipes', () => {
    const names = [...el.querySelectorAll<HTMLInputElement>('.paint-name')].map((i) => i.value);
    expect(names).toEqual(['Blue', 'Red', 'Yellow', 'White', 'Black']);
    const recipe = el.querySelector('.recipes-panel .mix')!;
    expect(text(recipe.querySelector('.recipe-name'))).toBe('Sage');
    expect(text(recipe.querySelector('.mix-drops'))).toBe('3 × Yellow · 1 × Blue');
    expect(text(recipe.querySelector('.closeness'))).toBe('Très proche');
  });

  it('picks the target on a photo, finds mixes and saves one', async () => {
    expect(findButton().disabled).toBe(true);
    pick(el, [fileOf('img', 'wall.jpg', 'image/jpeg')]);
    await settle(fixture);
    const img = el.querySelector<HTMLImageElement>('.photo img')!;
    Object.defineProperties(img, {
      naturalWidth: { value: 400 },
      naturalHeight: { value: 200 },
    });
    img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    img.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 25 }));
    await settle(fixture);
    expect(sampler.sample).toHaveBeenCalledWith(img, 100, 50);
    expect(text(el.querySelector('.target-hex'))).toBe('#f5c400');
    expect(el.querySelector<HTMLElement>('.marker')!.style.left).toBe('25%');

    await runSearch();
    expect(results()).toHaveLength(5);
    expect(text(results()[0].querySelector('.mix-drops'))).toBe('1 × Yellow');

    click(results()[0] as HTMLElement, 'Enregistrer');
    await settle(fixture);
    const name = results()[0].querySelector<HTMLInputElement>('.save-form input')!;
    expect(name.value).toBe('#f5c400');
    name.value = 'Lemon';
    name.dispatchEvent(new Event('input'));
    results()[0].querySelector('form')!.dispatchEvent(new Event('submit'));
    const save = http.expectOne({ method: 'POST', url: '/api/tools/recipes' });
    expect(save.request.body).toEqual({
      name: 'Lemon',
      target: '#f5c400',
      result: expect.stringMatching(/^#[0-9a-f]{6}$/),
      distance: expect.any(Number),
      drops: [{ name: 'Yellow', color: '#f5c400', drops: 1 }],
    });
    save.flush({ ...RECIPE, id: 10, name: 'Lemon' });
    await settle(fixture);
    const names = [...el.querySelectorAll('.recipes-panel .recipe-name')].map(text);
    expect(names).toEqual(['Lemon', 'Sage']);
  });

  it('clears the results when the target or the paints change', async () => {
    await setHex('8A9A5B');
    expect(text(el.querySelector('.target-hex'))).toBe('#8a9a5b');
    await runSearch();
    expect(results()).toHaveLength(5);

    const blue = el.querySelectorAll<HTMLInputElement>('.in-search input')[0];
    blue.checked = false;
    blue.dispatchEvent(new Event('change'));
    http
      .expectOne({ method: 'PATCH', url: '/api/tools/paints/1' })
      .flush({ ...PAINTS[0], in_search: false });
    await settle(fixture);
    expect(results()).toHaveLength(0);

    await runSearch();
    expect(results()).toHaveLength(5);
    await setHex('#123456');
    expect(results()).toHaveLength(0);
    // An invalid colour is ignored.
    await setHex('nope');
    expect(text(el.querySelector('.target-hex'))).toBe('#123456');
  });

  it('edits, adds and deletes paints', async () => {
    const name = el.querySelectorAll<HTMLInputElement>('.paint-name')[1];
    name.value = ' Crimson ';
    name.dispatchEvent(new Event('change'));
    const rename = http.expectOne({ method: 'PATCH', url: '/api/tools/paints/2' });
    expect(rename.request.body).toEqual({ name: 'Crimson' });
    rename.flush({ ...PAINTS[1], name: 'Crimson' });
    await settle(fixture);

    const color = el.querySelectorAll<HTMLInputElement>('.paint-row input[type=color]')[0];
    color.value = '#0000ff';
    color.dispatchEvent(new Event('change'));
    http
      .expectOne({ method: 'PATCH', url: '/api/tools/paints/1' })
      .flush(null, { status: 500, statusText: 'Error' });
    await settle(fixture);
    expect(text(el.querySelector('.notice'))).toContain('Une erreur est survenue');

    click(el, 'Ajouter une peinture');
    const add = http.expectOne({ method: 'POST', url: '/api/tools/paints' });
    expect(add.request.body).toEqual({ name: 'Paint 6', color: '#808080' });
    add.flush({ id: 6, name: 'Paint 6', color: '#808080', in_search: false });
    await settle(fixture);

    click(el, 'Supprimer Black');
    http.expectOne({ method: 'DELETE', url: '/api/tools/paints/5' }).flush(null);
    await settle(fixture);
    const names = [...el.querySelectorAll<HTMLInputElement>('.paint-name')].map((i) => i.value);
    expect(names).toEqual(['Blue', 'Crimson', 'Yellow', 'White', 'Paint 6']);
  });

  it('gives a paint the colour picked on the photo', async () => {
    const pipette = () =>
      el.querySelector<HTMLButtonElement>('[aria-label="Donner la couleur choisie à Red"]')!;
    expect(pipette().disabled).toBe(true);
    await setHex('#a0522d');
    pipette().click();
    const change = http.expectOne({ method: 'PATCH', url: '/api/tools/paints/2' });
    expect(change.request.body).toEqual({ color: '#a0522d' });
    change.flush({ ...PAINTS[1], color: '#a0522d' });
    await settle(fixture);
    const colors = el.querySelectorAll<HTMLInputElement>('.paint-row input[type=color]');
    expect(colors[1].value).toBe('#a0522d');
  });

  it('allows at most six paints in the search', async () => {
    click(el, 'Ajouter une peinture');
    http
      .expectOne('/api/tools/paints')
      .flush({ id: 6, name: 'Paint 6', color: '#808080', in_search: false });
    click(el, 'Ajouter une peinture');
    http
      .expectOne('/api/tools/paints')
      .flush({ id: 7, name: 'Paint 7', color: '#808080', in_search: false });
    await settle(fixture);
    const boxes = el.querySelectorAll<HTMLInputElement>('.in-search input');
    boxes[5].checked = true;
    boxes[5].dispatchEvent(new Event('change'));
    http
      .expectOne('/api/tools/paints/6')
      .flush({ id: 6, name: 'Paint 6', color: '#808080', in_search: true });
    await settle(fixture);

    boxes[6].checked = true;
    boxes[6].dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(boxes[6].checked).toBe(false);
    expect(text(el.querySelector('.notice'))).toBe(
      '6 peintures au plus peuvent être utilisées à la fois.',
    );
  });

  it('deletes a recipe after confirming, and reuses one as the target', async () => {
    click(el, 'Utiliser comme cible');
    await settle(fixture);
    expect(text(el.querySelector('.target-hex'))).toBe('#8a9a5b');

    click(el, 'Supprimer Sage');
    await settle(fixture);
    click(el, 'Supprimer ?');
    http.expectOne({ method: 'DELETE', url: '/api/tools/recipes/9' }).flush(null);
    await settle(fixture);
    expect(text(el.querySelector('.recipes-panel'))).toContain('Aucune recette');
  });

  it('refuses a file that is not an image', async () => {
    pick(el, [fileOf('x', 'notes.pdf')]);
    await settle(fixture);
    expect(el.querySelector('.photo')).toBeNull();
    expect(text(el.querySelector('.notice'))).toBe('Choisissez une image JPG, PNG ou WebP.');
  });
});

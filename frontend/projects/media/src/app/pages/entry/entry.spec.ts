import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';

import { EntryDetail } from '../../media/models';
import {
  BOOK,
  SERIES,
  WEBTOON,
  entry,
  flushMe,
  settle,
  setup,
  switchToEnglish,
} from '../../testing';
import { EntryPage } from './entry';
import { Dialogs } from '../../ui/dialogs';

describe('EntryPage', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<EntryPage>;
  let el: HTMLElement;

  beforeEach(() => {
    http = setup();
    vi.spyOn(TestBed.inject(Dialogs), 'confirm').mockResolvedValue(true);
  });
  afterEach(() => http.verify());

  async function render(detail: EntryDetail | null = entry()) {
    fixture = TestBed.createComponent(EntryPage);
    fixture.componentRef.setInput('id', '3');
    flushMe(http);
    fixture.detectChanges();
    const req = http.expectOne('/api/media/library/3');
    if (detail) req.flush(detail);
    else req.flush({ detail: 'Entry not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    if (detail?.item.type === 'book') {
      http
        .expectOne('/api/media/series')
        .flush([{ id: 5, name: 'Dune', volumes: 1, read: 0, owned: 0, cover_item: null }]);
      await settle();
    }
    await fixture.whenStable();
    el = fixture.nativeElement;
  }

  const button = (text: string) =>
    [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === text,
    ) as HTMLButtonElement;
  const buttons = () =>
    [...el.querySelectorAll('.buttons button')].map((b) => b.textContent?.trim());

  async function answer(method: string, url: string, detail: EntryDetail) {
    const req = http.expectOne({ method, url });
    req.flush(detail);
    await settle();
    await fixture.whenStable();
    return req.request.body;
  }

  it('shows the item in the current language, with its other titles and facts', async () => {
    await render();
    expect(el.querySelector('h1')?.textContent).toBe('Matrix');
    expect(el.querySelector('.original')?.textContent).toBe('The Matrix');
    expect(el.querySelector('.pill.type')?.textContent?.trim()).toBe('Film');
    expect([...el.querySelectorAll('.facts span')].map((s) => s.textContent)).toEqual([
      '1999',
      'Lana Wachowski, Lilly Wachowski',
      '136 min',
    ]);
    expect(el.querySelector('.genres a')?.getAttribute('href')).toBe('/videos?genre=Action');
    // Films can't be owned.
    expect(button("Je l'ai")).toBeUndefined();
    expect(el.querySelector('.synopsis')?.textContent).toBe('Néo.');
    expect(TestBed.inject(Title).getTitle()).toBe('Matrix · Media');
    expect(buttons()).toEqual(['Commencer', "Vu aujourd'hui", 'Vu, date inconnue', 'Pas pour moi']);
    // Films have no series panel.
    expect(el.querySelector('.series-fields')).toBeNull();

    await switchToEnglish(http);
    await fixture.whenStable();
    expect(el.querySelector('h1')?.textContent).toBe('The Matrix');
    expect(el.querySelector('.synopsis')?.textContent).toBe('Neo.');
    expect(TestBed.inject(Title).getTitle()).toBe('The Matrix · Media');
  });

  it('runs a status action', async () => {
    await render();
    button('Commencer').click();
    await answer(
      'POST',
      '/api/media/library/3/start',
      entry({
        status: 'in_progress',
        sessions: [{ id: 1, started_on: '2026-10-17', finished_on: null, undated: false }],
      }),
    );
    expect(el.querySelector('.state')?.textContent).toBe('En cours');
    expect(buttons()).toEqual(['Terminer', 'Abandonner']);
    expect(el.querySelector('.sessions .when')?.textContent?.trim()).toBe(
      'En cours depuis le 17 oct. 2026',
    );
  });

  it('records a read with the date unknown', async () => {
    await render(entry({ item: BOOK }));
    expect(buttons()).toEqual([
      'Commencer la lecture',
      "Lu aujourd'hui",
      'Lu, date inconnue',
      'Pas pour moi',
    ]);
    button('Lu, date inconnue').click();
    const req = http.expectOne((r) => r.url === '/api/media/library/3/finish');
    expect(req.request.params.get('undated')).toBe('true');
    req.flush(
      entry({
        item: BOOK,
        status: 'done',
        sessions: [{ id: 2, started_on: null, finished_on: null, undated: true }],
      }),
    );
    await settle();
    await fixture.whenStable();
    expect(el.querySelector('.sessions .when')?.textContent?.trim()).toBe('Date inconnue');
  });

  it('puts a book in a series, with its volume', async () => {
    await render(entry({ item: BOOK }));
    const select = el.querySelector('.series-fields select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent?.trim())).toEqual([
      'Aucune série',
      'Dune',
      'Nouvelle série…',
    ]);
    select.value = '5';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(
      await answer(
        'PATCH',
        '/api/media/library/3',
        entry({ item: BOOK, series_id: 5, series_name: 'Dune' }),
      ),
    ).toEqual({ series_id: 5 });
    http.expectOne('/api/media/series').flush([]);
    await settle();
    await fixture.whenStable();
    expect(el.querySelector('.in-series a')?.getAttribute('href')).toBe('/series/5');

    const volume = el.querySelector('.series-fields input') as HTMLInputElement;
    volume.value = '2';
    volume.dispatchEvent(new Event('change'));
    expect(
      await answer(
        'PATCH',
        '/api/media/library/3',
        entry({ item: BOOK, series_id: 5, series_name: 'Dune', series_volume: 2 }),
      ),
    ).toEqual({ series_volume: 2 });
    expect(el.querySelector('.in-series')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Dune · t. 2',
    );
  });

  it("edits a book's details, checking the year and ISBN in the page", async () => {
    await render(entry({ item: BOOK }));
    expect(button('Modifier les infos')).toBeDefined();
    button('Modifier les infos').click();
    await fixture.whenStable();
    const form = el.querySelector('.details-form') as HTMLFormElement;
    expect(el.querySelector('h1')).toBeNull();
    const field = (name: string) =>
      form.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement;
    expect(field('title').value).toBe('Dune');
    expect(field('creators').value).toBe('Frank Herbert');
    expect(field('isbn').value).toBe('9780441013593');
    const type = (name: string, value: string) => {
      field(name).value = value;
      field(name).dispatchEvent(new Event('input'));
    };

    type('isbn', '978-0-441-01359-4');
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toBe('ISBN invalide.');
    type('isbn', '978-0-441-01359-3');
    type('year', '10000');
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toContain('0 à 9999');

    type('year', '1965');
    type('title', ' Dune (édition) ');
    type('genres', 'SF, , Classique, SF');
    type('synopsis', '  ');
    form.dispatchEvent(new Event('submit'));
    await settle();
    const edited = { ...BOOK, title: 'Dune (édition)', year: 1965, genres: ['SF', 'Classique'] };
    expect(await answer('PUT', '/api/media/library/3/item', entry({ item: edited }))).toEqual({
      title: 'Dune (édition)',
      creators: 'Frank Herbert',
      year: 1965,
      isbn: '9780441013593',
      genres: ['SF', 'Classique'],
      synopsis: null,
    });
    expect(el.querySelector('.details-form')).toBeNull();
    expect(el.querySelector('h1')?.textContent).toBe('Dune (édition)');
  });

  it('offers no details edit for films', async () => {
    await render();
    expect(button('Modifier les infos')).toBeUndefined();
  });

  it('creates a series from the select', async () => {
    const ask = vi.spyOn(TestBed.inject(Dialogs), 'prompt').mockResolvedValue('One Piece');
    await render(entry({ item: BOOK }));
    const select = el.querySelector('.series-fields select') as HTMLSelectElement;
    select.value = 'new';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(ask).toHaveBeenCalledWith({
      title: 'dialog.newSeries',
      label: 'entry.newSeriesPrompt',
      confirm: 'dialog.create',
    });
    const create = http.expectOne({ method: 'POST', url: '/api/media/series' });
    expect(create.request.body).toEqual({ name: 'One Piece' });
    create.flush({ id: 6, name: 'One Piece', volumes: 0, read: 0, owned: 0, cover_item: null });
    await settle();
    expect(
      await answer('PATCH', '/api/media/library/3', entry({ item: BOOK, series_id: 6 })),
    ).toEqual({ series_id: 6 });
    http.expectOne('/api/media/series').flush([]);
  });

  it('adds a read with the date unknown from the history', async () => {
    await render();
    button('Ajouter un visionnage').click();
    await fixture.whenStable();
    const undated = el.querySelector('.new-session input[type="checkbox"]') as HTMLInputElement;
    undated.click();
    await fixture.whenStable();
    expect(
      (el.querySelector('.new-session input[name="start"]') as HTMLInputElement).disabled,
    ).toBe(true);
    button('Ajouter').click();
    expect(
      await answer(
        'POST',
        '/api/media/library/3/sessions',
        entry({ sessions: [{ id: 4, started_on: null, finished_on: null, undated: true }] }),
      ),
    ).toEqual({ started_on: null, finished_on: null, undated: true });
  });

  it('shows a refused transition', async () => {
    await render(entry({ status: 'in_progress' }));
    button('Terminer').click();
    http
      .expectOne('/api/media/library/3/finish')
      .flush({ detail: 'Already done' }, { status: 409, statusText: 'Conflict' });
    await settle();
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toBe('Already done');
  });

  it('offers +1 episode on a series in progress, and its progress', async () => {
    await render(
      entry({
        item: SERIES,
        status: 'in_progress',
        current_season: 1,
        current_episode: 9,
        progress: { watched: 9, total: 19 },
      }),
    );
    expect(buttons()).toEqual(['+1 épisode', 'Terminer', 'Abandonner']);
    expect(el.querySelector('.ring')?.textContent?.trim()).toBe('47%');
    expect(
      [...el.querySelectorAll('.state')].map((s) => s.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(['En cours', 'S1 · E9 sur 9']);
    button('+1 épisode').click();
    await answer(
      'POST',
      '/api/media/library/3/next-episode',
      entry({ item: SERIES, status: 'in_progress', current_season: 2, current_episode: 1 }),
    );
    expect((el.querySelector('.progress input') as HTMLInputElement).value).toBe('2');
  });

  it('offers +1 chapter on a webtoon in progress, and sets the chapter by hand', async () => {
    await render(
      entry({
        item: WEBTOON,
        status: 'in_progress',
        current_chapter: 147,
        progress: { watched: 147, total: 588 },
      }),
    );
    expect(buttons()).toEqual(['+1 chapitre', 'Terminer', 'Abandonner']);
    expect(el.querySelector('.facts')?.textContent).toContain('588 chapitres');
    expect(el.querySelector('.ring')?.textContent?.trim()).toBe('25%');
    expect(
      [...el.querySelectorAll('.state')].map((s) => s.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(['En cours de lecture', 'Ch. 147 sur 588']);
    expect(el.textContent).toContain('Lectures');
    button('+1 chapitre').click();
    await answer(
      'POST',
      '/api/media/library/3/next-chapter',
      entry({ item: WEBTOON, status: 'in_progress', current_chapter: 148 }),
    );
    const input = el.querySelector('.progress input') as HTMLInputElement;
    expect(input.value).toBe('148');

    input.value = '10000';
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('entre 0 et 9999');

    input.value = '200';
    input.dispatchEvent(new Event('change'));
    const body = await answer(
      'PATCH',
      '/api/media/library/3',
      entry({ item: WEBTOON, status: 'in_progress', current_chapter: 200 }),
    );
    expect(body).toEqual({ current_chapter: 200 });
  });

  it('rates, toggles owned and saves notes on blur', async () => {
    await render(entry({ item: BOOK }));
    (el.querySelectorAll('ab-star-rating .half.right')[2] as HTMLButtonElement).click();
    expect(await answer('PATCH', '/api/media/library/3', entry({ item: BOOK, rating: 6 }))).toEqual(
      {
        rating: 6,
      },
    );
    expect(el.querySelector('ab-star-rating .value')?.textContent?.trim()).toBe('3 / 5');

    expect(el.textContent).toContain('Non possédé.');
    button("Je l'ai").click();
    expect(
      await answer('PATCH', '/api/media/library/3', entry({ item: BOOK, owned: true })),
    ).toEqual({
      owned: true,
    });
    expect(el.textContent).not.toContain('Non possédé.');

    const notes = el.querySelector('textarea') as HTMLTextAreaElement;
    notes.value = '  Great  ';
    notes.dispatchEvent(new Event('input'));
    notes.dispatchEvent(new Event('blur'));
    expect(
      await answer('PATCH', '/api/media/library/3', entry({ item: BOOK, notes: 'Great' })),
    ).toEqual({
      notes: 'Great',
    });
    expect(el.querySelector('.panel.wide .section-title small')?.textContent).toContain(
      'Enregistré',
    );
  });

  it('refuses a session finishing before it starts, in the page', async () => {
    await render();
    button('Ajouter un visionnage').click();
    await fixture.whenStable();
    const [start, finish] = [...el.querySelectorAll('.new-session input')] as HTMLInputElement[];
    start.value = '2026-05-02';
    start.dispatchEvent(new Event('input'));
    finish.value = '2026-05-01';
    finish.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (el.querySelector('.new-session button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toBe(
      'La date de fin ne peut pas précéder la date de début.',
    );
  });

  it('adds a past session', async () => {
    await render();
    expect(el.querySelector('.new-session')).toBeNull();
    button('Ajouter un visionnage').click();
    await fixture.whenStable();
    const [start, finish] = [...el.querySelectorAll('.new-session input')] as HTMLInputElement[];
    start.value = '2020-01-01';
    start.dispatchEvent(new Event('input'));
    finish.value = '2020-01-10';
    finish.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (el.querySelector('.new-session button') as HTMLButtonElement).click();
    const body = await answer(
      'POST',
      '/api/media/library/3/sessions',
      entry({
        sessions: [{ id: 4, started_on: '2020-01-01', finished_on: '2020-01-10', undated: false }],
      }),
    );
    expect(body).toEqual({ started_on: '2020-01-01', finished_on: '2020-01-10' });
    expect(el.querySelectorAll('.sessions li').length).toBe(1);
    expect(el.querySelector('.sessions .when')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '1 janv. 2020 → 10 janv. 2020 · 9 j',
    );
    // The form closes once the read is added.
    expect(el.querySelector('.new-session')).toBeNull();
  });

  it('numbers reads oldest first and edits one in place', async () => {
    await render(
      entry({
        item: BOOK,
        status: 'done',
        sessions: [
          { id: 5, started_on: '2024-03-01', finished_on: '2024-03-20', undated: false },
          { id: 6, started_on: null, finished_on: null, undated: true },
        ],
      }),
    );
    const rows = () => [...el.querySelectorAll('.sessions li')] as HTMLElement[];
    expect(rows().map((li) => li.querySelector('.ordinal')?.textContent?.trim())).toEqual([
      '2e lecture',
      '1re lecture',
    ]);
    expect(rows()[1].querySelector('.when')?.textContent?.trim()).toBe('Date inconnue');
    expect(rows()[0].querySelector('input')).toBeNull();

    (rows()[1].querySelector('[data-testid="edit-session"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    const finish = rows()[1].querySelector('input[name="finish"]') as HTMLInputElement;
    finish.value = '2019-06-01';
    finish.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    button('Enregistrer').click();
    const body = await answer(
      'PUT',
      '/api/media/library/3/sessions/6',
      entry({
        item: BOOK,
        status: 'done',
        sessions: [
          { id: 5, started_on: '2024-03-01', finished_on: '2024-03-20', undated: false },
          { id: 6, started_on: null, finished_on: '2019-06-01', undated: false },
        ],
      }),
    );
    expect(body).toEqual({ started_on: null, finished_on: '2019-06-01', undated: false });
    expect(rows()[1].querySelector('input')).toBeNull();
    expect(rows()[1].querySelector('.when')?.textContent?.trim()).toBe('Fini le 1 juin 2019');
  });

  it('removes the entry after confirmation', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await render();
    button('Retirer de la bibliothèque').click();
    expect(TestBed.inject(Dialogs).confirm).toHaveBeenCalledWith({
      title: 'entry.remove',
      message: 'entry.confirmRemove',
      params: { title: 'Matrix' },
      confirm: 'dialog.remove',
      danger: true,
    });
    await settle();
    http
      .expectOne({ method: 'DELETE', url: '/api/media/library/3' })
      .flush(null, { status: 204, statusText: '' });
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/videos']);
  });

  it("says when the entry doesn't exist (or isn't yours)", async () => {
    await render(null);
    expect(el.querySelector('.error')?.textContent).toBe('Entrée introuvable.');
    expect(el.querySelector('h1')).toBeNull();
  });

  it('replaces the cover with a file or an image URL', async () => {
    await render();
    expect(el.querySelector('.cover-form')).toBeNull();
    button('Changer la couverture').click();
    await fixture.whenStable();
    expect(el.querySelector('.cover-form p')?.textContent).toContain('pour tous ceux');

    const file = new File(['png'], 'cover.png', { type: 'image/png' });
    const picker = el.querySelector('.cover-form input[type="file"]') as HTMLInputElement;
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    picker.dispatchEvent(new Event('change'));
    const upload = http.expectOne({ method: 'PUT', url: '/api/media/library/3/cover' });
    expect(upload.request.body).toBe(file);
    expect(upload.request.headers.get('Content-Type')).toBe('image/png');
    const updated = entry({ item: { ...entry().item, updated_at: '2026-11-20T10:00:00Z' } });
    upload.flush(updated);
    await settle();
    await fixture.whenStable();
    expect(el.querySelector('.cover-form')).toBeNull();
    expect(el.querySelector('.cover img')?.getAttribute('src')).toBe(
      `/api/media/items/${updated.item.id}/cover?v=${Date.parse('2026-11-20T10:00:00Z')}`,
    );

    button('Changer la couverture').click();
    await fixture.whenStable();
    const url = el.querySelector('input[name="coverUrl"]') as HTMLInputElement;
    url.value = ' https://img.example/dune.jpg ';
    url.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    button('Utiliser').click();
    expect(await answer('POST', '/api/media/library/3/cover/from-url', updated)).toEqual({
      url: 'https://img.example/dune.jpg',
    });
    expect(el.querySelector('.cover-form')).toBeNull();
  });
});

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
  viewing,
} from '../../testing';
import { EntryPage } from './entry';
import { Dialogs } from '../../ui/dialogs';
import { today } from '../../media/days';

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
    expect(buttons()).toEqual(["Vu aujourd'hui", 'Vu, date inconnue', 'Pas pour moi']);
    // Films have no series panel.
    expect(el.querySelector('.series-fields')).toBeNull();

    await switchToEnglish(http);
    await fixture.whenStable();
    expect(el.querySelector('h1')?.textContent).toBe('The Matrix');
    expect(el.querySelector('.synopsis')?.textContent).toBe('Neo.');
    expect(TestBed.inject(Title).getTitle()).toBe('The Matrix · Media');
  });

  const text = (selector: string) =>
    [...el.querySelectorAll(selector)].map((e) => e.textContent?.replace(/\s+/g, ' ').trim());
  const tiles = () => [...el.querySelectorAll('[data-testid="episode"]')] as HTMLButtonElement[];
  function type(input: Element | null, value: string, event = 'change') {
    (input as HTMLInputElement).value = value;
    input!.dispatchEvent(new Event(event));
  }

  it('finishes a film today, then again', async () => {
    await render();
    button("Vu aujourd'hui").click();
    await answer(
      'POST',
      '/api/media/library/3/finish',
      entry({
        status: 'done',
        last_viewed_on: '2026-12-30',
        viewings: [viewing({ viewed_on: '2026-12-30' })],
      }),
    );
    expect(text('.state')).toEqual(['Vu']);
    expect(text('.last')).toEqual(['Dernier visionnage le 30 déc. 2026']);
    expect(buttons()).toEqual(["Revu aujourd'hui"]);
    button("Revu aujourd'hui").click();
    expect(
      await answer('POST', '/api/media/library/3/viewings', entry({ status: 'done' })),
    ).toEqual({ viewed_on: today() });
  });

  it('reads a book with the date unknown', async () => {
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
    req.flush(entry({ item: BOOK, status: 'done', viewings: [viewing()] }));
    await settle();
    await fixture.whenStable();
    expect(text('.dates li .muted')).toEqual(['Date inconnue']);
    expect(buttons()).toEqual(['Relire']);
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
    const fill = (name: string, value: string) => {
      field(name).value = value;
      field(name).dispatchEvent(new Event('input'));
    };

    fill('isbn', '978-0-441-01359-4');
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toBe('ISBN invalide.');
    fill('isbn', '978-0-441-01359-3');
    fill('year', '10000');
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toContain('0 à 9999');

    fill('year', '1965');
    fill('title', ' Dune (édition) ');
    fill('genres', 'SF, , Classique, SF');
    fill('synopsis', '  ');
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

  it('lists the dates of a film, to change, forget, remove or add', async () => {
    const seen = entry({
      status: 'done',
      viewings: [viewing({ id: 5, viewed_on: '2024-03-20' }), viewing({ id: 6 })],
    });
    await render(seen);
    const days = () => [...el.querySelectorAll('.dates input')] as HTMLInputElement[];
    expect(days().map((d) => d.value)).toEqual(['2024-03-20', '']);

    // A year being typed isn't a date yet.
    type(days()[0], '0002-03-20');
    http.expectNone({ method: 'PUT' });
    type(days()[0], '2019-06-01');
    expect(await answer('PUT', '/api/media/library/3/viewings/5', seen)).toEqual({
      viewed_on: '2019-06-01',
    });
    button('Sans date').click();
    expect(await answer('PUT', '/api/media/library/3/viewings/5', seen)).toEqual({
      viewed_on: null,
    });
    (el.querySelector('.dates .danger') as HTMLButtonElement).click();
    await settle();
    await answer('DELETE', '/api/media/library/3/viewings/5', seen);

    type(el.querySelector('.add-date input'), '2020-01-10');
    button('Ajouter cette date').click();
    expect(await answer('POST', '/api/media/library/3/viewings', seen)).toEqual({
      viewed_on: '2020-01-10',
    });
    button('Ajouter sans date').click();
    expect(await answer('POST', '/api/media/library/3/viewings', seen)).toEqual({
      viewed_on: null,
    });
  });

  it('shows a refused transition', async () => {
    await render(entry({ item: BOOK, status: 'in_progress' }));
    button('Terminer').click();
    http
      .expectOne('/api/media/library/3/finish')
      .flush({ detail: 'Already done' }, { status: 409, statusText: 'Conflict' });
    await settle();
    await fixture.whenStable();
    expect(el.querySelector('.error')?.textContent).toBe('Already done');
  });

  const SEVERANCE = entry({
    item: SERIES,
    status: 'in_progress',
    current_season: 1,
    current_episode: 4,
    next_episode: { season: 1, episode: 2 },
    progress: { watched: 3, total: 19 },
    viewings: [
      viewing({ id: 14, season: 1, episode: 4, viewed_on: '2024-02-03' }),
      viewing({ id: 13, season: 1, episode: 3, viewed_on: `${new Date().getFullYear()}-01-02` }),
      viewing({ id: 11, season: 1, episode: 1 }),
    ],
  });

  it('shows how many seasons and episodes a series has, and the day of each', async () => {
    await render(SEVERANCE);
    expect(text('.counts > div')).toEqual(['saisons2', 'épisodes19', 'vus3', 'restants16']);
    expect(text('.season-head .name')).toEqual(['Saison 1', 'Saison 2']);
    expect(text('.season-head .progress-text')).toEqual(['3 vus sur 9', 'Pas commencée']);
    // Only the season being watched is open.
    expect(tiles().length).toBe(9);
    expect(text('.tile .day').slice(0, 5)).toEqual([
      'Sans date',
      'À voir',
      '2 janv.',
      '3 févr. 2024',
      'Pas vu',
    ]);
    expect(buttons()).toEqual(["S1 E2 vu aujourd'hui", 'Abandonner']);
    (el.querySelectorAll('.season-head')[1] as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(tiles().length).toBe(19);
  });

  it('marks an episode watched today, then the ones missed before it', async () => {
    await render(SEVERANCE);
    tiles()[5].click();
    const watched = {
      ...SEVERANCE,
      viewings: [
        viewing({ id: 16, season: 1, episode: 6, viewed_on: '2026-02-01' }),
        ...SEVERANCE.viewings,
      ],
    };
    expect(await answer('POST', '/api/media/library/3/viewings', watched)).toEqual({
      viewed_on: today(),
      episodes: [{ season: 1, episode: 6 }],
    });
    expect((el.querySelector('.edit-day input') as HTMLInputElement).value).toBe('2026-02-01');
    button("Les 2 épisodes d'avant aussi").click();
    expect(await answer('POST', '/api/media/library/3/viewings', watched)).toEqual({
      viewed_on: '2026-02-01',
      episodes: [
        { season: 1, episode: 2 },
        { season: 1, episode: 5 },
      ],
    });
  });

  it("changes an episode's date, forgets it or takes it back", async () => {
    await render(SEVERANCE);
    tiles()[3].click();
    await fixture.whenStable();
    type(el.querySelector('.edit-day input'), '2024-02-10');
    expect(await answer('PUT', '/api/media/library/3/viewings/14', SEVERANCE)).toEqual({
      viewed_on: '2024-02-10',
    });
    button('Sans date').click();
    expect(await answer('PUT', '/api/media/library/3/viewings/14', SEVERANCE)).toEqual({
      viewed_on: null,
    });
    button('Pas vu').click();
    await answer('DELETE', '/api/media/library/3/viewings/14', SEVERANCE);
    expect(el.querySelector('.edit-day')).toBeNull();
  });

  it('marks what is left of a season without a date', async () => {
    await render(SEVERANCE);
    button('vu, sans date').click();
    const body = (await answer('POST', '/api/media/library/3/viewings', SEVERANCE)) as {
      viewed_on: null;
      episodes: { episode: number }[];
    };
    expect(body.viewed_on).toBeNull();
    expect(body.episodes.map((e) => e.episode)).toEqual([2, 5, 6, 7, 8, 9]);
  });

  it('keeps the earlier dates in sight when a series is watched again', async () => {
    await render({
      ...SEVERANCE,
      run: 2,
      viewings: [
        viewing({ id: 21, run: 2, season: 1, episode: 1, viewed_on: '2025-05-01' }),
        viewing({ id: 11, season: 1, episode: 1, viewed_on: '2022-05-01' }),
        viewing({ id: 12, season: 1, episode: 2, viewed_on: '2022-05-02' }),
      ],
    });
    expect(text('.state')).toEqual(['En cours', '2e visionnage']);
    expect(text('.tile .day').slice(0, 2)).toEqual(['1 mai 2025', '2 mai 2022']);
    expect(
      tiles()
        .map((t) => t.classList.contains('seen'))
        .slice(0, 2),
    ).toEqual([true, false]);
    tiles()[0].click();
    await fixture.whenStable();
    expect(text('.others')).toEqual(['Aussi vu : 1 mai 2022']);
  });

  it('grows the grid of a series whose episode counts are unknown', async () => {
    const show = entry({
      item: { ...SERIES, season_episode_counts: null },
      status: 'in_progress',
      next_episode: { season: 1, episode: 2 },
      viewings: [viewing({ id: 11, season: 1, episode: 1 })],
    });
    await render(show);
    expect(tiles().length).toBe(2);
    expect(text('.counts > div')).toEqual(['vus1']);
    expect(buttons()).toEqual(["S1 E2 vu aujourd'hui", 'Terminer', 'Abandonner']);
    type(el.querySelector('.up-to input'), '4');
    button("vu aujourd'hui").click();
    expect(await answer('POST', '/api/media/library/3/viewings', show)).toEqual({
      viewed_on: today(),
      episodes: [2, 3, 4].map((episode) => ({ season: 1, episode })),
    });
    button('Saison 2').click();
    await fixture.whenStable();
    expect(text('.season-head .name')).toEqual(['Saison 1', 'Saison 2']);
    expect(tiles().length).toBe(3);
  });

  it('offers to finish a series when no known episode is left', async () => {
    await render({ ...SEVERANCE, next_episode: null });
    expect(buttons()).toEqual(['Terminer', 'Abandonner']);
  });

  it('shows a webtoon by blocks and by reading day', async () => {
    const tower = entry({
      item: { ...WEBTOON, chapter_count: 200 },
      status: 'in_progress',
      current_chapter: 112,
      progress: { watched: 112, total: 200 },
      viewings: [
        viewing({ id: 3, chapter: 112, viewed_on: '2025-12-28' }),
        viewing({ id: 2, chapter: 104, viewed_on: '2025-12-21' }),
        viewing({ id: 1, chapter: 60 }),
      ],
    });
    await render(tower);
    expect(text('.counts > div')).toEqual(['chapitres200', 'lus112', 'restants88']);
    expect(text('.blocks li')).toEqual([
      '1 à 50 Lus, sans date',
      '51 à 100 Lus le 21 déc. 2025',
      '101 à 150 112 lus sur 150',
      '151 à 200 Pas lus',
    ]);
    expect(text('.dates .what')).toEqual([
      'Chapitres 105 à 112',
      'Chapitres 61 à 104',
      'Chapitres 1 à 60',
    ]);
    expect(buttons()).toEqual(["Chapitre 113 lu aujourd'hui", 'Abandonner']);
    button("Chapitre 113 lu aujourd'hui").click();
    expect(await answer('POST', '/api/media/library/3/viewings', tower)).toEqual({
      viewed_on: today(),
      chapter: 113,
    });

    const [chapter, day] = [...el.querySelectorAll('.up-to input')];
    type(chapter, '125');
    type(day, '2026-01-02');
    button('Enregistrer').click();
    expect(await answer('POST', '/api/media/library/3/viewings', tower)).toEqual({
      viewed_on: '2026-01-02',
      chapter: 125,
    });
  });

  it('stops the blocks of an ongoing webtoon at the one being read', async () => {
    await render(
      entry({
        item: { ...WEBTOON, chapter_count: null },
        status: 'in_progress',
        current_chapter: 60,
        viewings: [viewing({ chapter: 60 })],
      }),
    );
    expect(text('.counts > div')).toEqual(['chapitres lus60']);
    expect(text('.blocks .range')).toEqual(['1 à 50', '51 à 100']);
    expect(buttons()).toEqual(["Chapitre 61 lu aujourd'hui", 'Terminer', 'Abandonner']);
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
    expect(el.querySelector('section.panel.wide .section-title small')?.textContent).toContain(
      'Enregistré',
    );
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

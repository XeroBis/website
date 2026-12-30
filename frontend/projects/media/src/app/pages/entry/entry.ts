import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon, IconName, LanguageService, httpStatus } from '@shared';

import { TYPE_ICON, TYPE_LABEL, hue, isRead, shelfUrl, statusLabel } from '../../media/labels';
import { LocalSynopsisPipe, LocalTitlePipe, localTitle } from '../../media/local-title';
import { normalizeIsbn } from '../../media/isbn';
import { MediaApi, errorMessage } from '../../media/media-api';
import {
  BookSeries,
  EntryDetail,
  EntryRequest,
  EntryUpdate,
  QuickAction,
} from '../../media/models';
import { Poster } from '../../ui/poster';
import { StarRating } from '../../ui/star-rating';
import { Dialogs } from '../../ui/dialogs';
import { today } from '../../media/days';
import { Chapters } from './chapters';
import { Dates } from './dates';
import { Episodes } from './episodes';

interface StatusButton {
  request: EntryRequest;
  label: string;
  params?: object;
  icon?: IconName;
  style: '' | 'soft' | 'ghost';
}

/** The book details form, as typed (genres comma-separated). */
interface DetailsDraft {
  title: string;
  creators: string;
  year: string;
  isbn: string;
  genres: string;
  synopsis: string;
}

@Component({
  selector: 'ab-entry',
  imports: [
    Chapters,
    DatePipe,
    Dates,
    Episodes,
    Icon,
    FormsModule,
    RouterLink,
    Poster,
    StarRating,
    TranslatePipe,
    LocalTitlePipe,
    LocalSynopsisPipe,
  ],
  templateUrl: './entry.html',
})
export class EntryPage {
  private readonly api = inject(MediaApi);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly dialogs = inject(Dialogs);
  protected readonly lang = inject(LanguageService).current;

  /** Route param. */
  readonly id = input.required<string>();

  protected readonly entry = signal<EntryDetail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly notes = signal('');
  protected readonly notesSaved = signal(false);
  /** The cover editor (file or URL) under the cover. */
  protected readonly coverOpen = signal(false);
  protected readonly coverUrl = signal('');
  /** Books: the details form (title, author, year, ISBN, genres, description), open in place of the title. */
  protected readonly editingDetails = signal(false);
  protected readonly draft = signal<DetailsDraft>({
    title: '',
    creators: '',
    year: '',
    isbn: '',
    genres: '',
    synopsis: '',
  });
  /** Books: the user's series, for the Series panel's select. */
  protected readonly allSeries = signal<BookSeries[]>([]);

  protected readonly icon = TYPE_ICON;
  protected readonly typeLabel = TYPE_LABEL;
  protected readonly shelfUrl = shelfUrl;
  protected readonly statusLabel = statusLabel;

  /** The other-language and original titles, when they differ from the one shown. */
  protected readonly otherTitles = computed(() => {
    const item = this.entry()?.item;
    if (!item) return [];
    const shown = localTitle(item, this.lang());
    const others = [item.title, item.title_fr, item.original_title].filter(
      (t): t is string => !!t && t.toLowerCase() !== shown.toLowerCase(),
    );
    return [...new Set(others)];
  });
  protected readonly hue = computed(() => {
    const e = this.entry();
    return e ? hue(e.item) : 0;
  });
  /** Books and webtoons are read, films and series watched (labels). */
  protected readonly reading = computed(() => {
    const e = this.entry();
    return e ? isRead(e.item.type) : false;
  });
  /** A series' or webtoon's figures: how much there is, seen and left. */
  protected readonly counts = computed((): { label: string; value: number; seen?: boolean }[] => {
    const e = this.entry();
    if (e?.item.type === 'webtoon') {
      const total = e.item.chapter_count;
      const read = e.current_chapter ?? 0;
      return [
        ...(total ? [{ label: 'entry.count.chapters', value: total }] : []),
        { label: total ? 'entry.count.read' : 'entry.count.chaptersRead', value: read, seen: true },
        ...(total ? [{ label: 'entry.count.left', value: Math.max(0, total - read) }] : []),
      ];
    }
    if (e?.item.type !== 'series') return [];
    const seasons = e.item.season_episode_counts?.length;
    const watched = new Set(
      e.viewings
        .filter((v) => v.run === e.run && v.episode !== null)
        .map((v) => `${v.season}-${v.episode}`),
    ).size;
    return [
      ...(seasons
        ? [
            {
              label: seasons === 1 ? 'entry.count.season' : 'entry.count.seasons',
              value: seasons,
            },
          ]
        : []),
      ...(e.progress ? [{ label: 'entry.count.episodes', value: e.progress.total }] : []),
      { label: 'entry.count.watched', value: watched, seen: true },
      ...(e.progress
        ? [{ label: 'entry.count.left', value: e.progress.total - e.progress.watched }]
        : []),
    ];
  });
  /** A series or webtoon recorded as a whole, without its episodes or chapters. */
  protected readonly hasWhole = computed(
    () => this.entry()?.viewings.some((v) => v.episode === null && v.chapter === null) ?? false,
  );

  protected readonly buttons = computed((): StatusButton[] => {
    const e = this.entry();
    if (!e || e.status === 'done') return e ? [this.again(e)] : [];
    const { type } = e.item;
    const read = isRead(type);
    const act =
      (action: QuickAction, undated = false) =>
      () =>
        this.api.act(e.id, action, undated);
    const next = this.next(e);
    const start: StatusButton[] =
      type === 'book' && e.status !== 'in_progress'
        ? [
            {
              request: act('start'),
              label: e.status === 'want' ? 'action.startReading' : 'action.resume',
              icon: 'play',
              style: '',
            },
          ]
        : [];
    // With a known end, a series or webtoon finishes with its last episode or chapter.
    const endless = e.progress === null || (type === 'series' && !e.next_episode);
    const finish: StatusButton[] = [];
    if (e.status === 'in_progress') {
      if (endless) {
        finish.push({
          request: act('finish'),
          label: 'action.finish',
          icon: 'check',
          style: next.length ? 'soft' : '',
        });
      }
    } else {
      if (type === 'film' || type === 'book') {
        finish.push({
          request: act('finish'),
          label: read ? 'action.readToday' : 'action.watchedToday',
          icon: 'check',
          style: start.length ? 'soft' : '',
        });
      }
      finish.push({
        request: act('finish', true),
        label: next.length
          ? read
            ? 'action.allReadUndated'
            : 'action.allWatchedUndated'
          : read
            ? 'action.readUndated'
            : 'action.watchedUndated',
        icon: 'check',
        style: 'soft',
      });
    }
    const drop: StatusButton[] =
      e.status === 'dropped'
        ? []
        : [
            {
              request: act('drop'),
              label: e.status === 'want' ? 'action.notForMe' : 'action.drop',
              style: 'ghost',
            },
          ];
    return [...next, ...start, ...finish, ...drop];
  });

  /** The next episode or chapter, seen today. */
  private next(e: EntryDetail): StatusButton[] {
    if (e.item.type === 'series' && e.next_episode) {
      const episode = e.next_episode;
      return [
        {
          request: () => this.api.addViewing(e.id, { viewed_on: today(), episodes: [episode] }),
          label: 'action.episodeToday',
          params: episode,
          icon: 'check',
          style: '',
        },
      ];
    }
    if (e.item.type === 'webtoon') {
      const chapter = (e.current_chapter ?? 0) + 1;
      return [
        {
          request: () => this.api.addViewing(e.id, { viewed_on: today(), chapter }),
          label: 'action.chapterToday',
          params: { chapter },
          icon: 'check',
          style: '',
        },
      ];
    }
    return [];
  }

  /** A film takes one more date; the others start over. */
  private again(e: EntryDetail): StatusButton {
    if (e.item.type === 'film') {
      return {
        request: () => this.api.addViewing(e.id, { viewed_on: today() }),
        label: 'action.watchedAgainToday',
        icon: 'again',
        style: '',
      };
    }
    return {
      request: () => this.api.act(e.id, 'start'),
      label: isRead(e.item.type) ? 'action.readAgain' : 'action.watchAgain',
      icon: 'again',
      style: '',
    };
  }

  constructor() {
    effect(() => {
      const id = Number(this.id());
      this.entry.set(null);
      this.run(() => this.api.entry(id)).then((ok) => {
        if (ok && this.entry()?.item.type === 'book') this.loadSeries();
      });
    });
    // The tab shows the title in the current language, also after a switch.
    effect(() => {
      const item = this.entry()?.item;
      if (item) this.title.setTitle(`${localTitle(item, this.lang())} · Media`);
    });
  }

  protected async run(request: EntryRequest): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const entry = await request();
      this.entry.set(entry);
      this.notes.set(entry.notes ?? '');
      return true;
    } catch (e) {
      this.error.set(httpStatus(e) === 404 ? 'entry.notFound' : errorMessage(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private update(changes: EntryUpdate): Promise<boolean> {
    const id = this.entry()!.id;
    return this.run(() => this.api.update(id, changes));
  }

  private loadSeries(): void {
    this.api.allSeries().then(
      (list) => this.allSeries.set(list),
      () => {},
    );
  }

  /** The select's value: a series id, '' for none, or 'new' (asks for a name). */
  protected async setSeries(value: string, select: HTMLSelectElement): Promise<void> {
    const e = this.entry()!;
    if (value === 'new') {
      const name = await this.dialogs.prompt({
        title: 'dialog.newSeries',
        label: 'entry.newSeriesPrompt',
        confirm: 'dialog.create',
      });
      if (!name) {
        select.value = e.series_id === null ? '' : String(e.series_id);
        return;
      }
      try {
        const created = await this.api.createSeries(name);
        this.allSeries.update((list) => [...list, created]);
        value = String(created.id);
      } catch (err) {
        this.error.set(errorMessage(err));
        select.value = e.series_id === null ? '' : String(e.series_id);
        return;
      }
    }
    const seriesId = value === '' ? null : Number(value);
    if (seriesId === e.series_id) return;
    if (await this.update({ series_id: seriesId })) this.loadSeries();
  }

  protected saveVolume(value: string): void {
    const volume = value.trim() === '' ? null : Number(value);
    if (volume !== null && (!Number.isInteger(volume) || volume < 0 || volume > 9999)) {
      this.error.set('entry.errorVolume');
      return;
    }
    if (volume === this.entry()!.series_volume) return;
    this.update({ series_volume: volume });
  }

  protected rate(rating: number | null): void {
    this.update({ rating });
  }

  protected async saveNotes(): Promise<void> {
    const notes = this.notes().trim();
    if (notes === (this.entry()!.notes ?? '')) return;
    if (await this.update({ notes: notes || null })) {
      this.notesSaved.set(true);
      setTimeout(() => this.notesSaved.set(false), 2000);
    }
  }

  protected toggleOwned(): void {
    this.update({ owned: !this.entry()!.owned });
  }

  protected openDetails(): void {
    const item = this.entry()!.item;
    this.draft.set({
      title: item.title,
      creators: item.creators ?? '',
      year: item.year === null ? '' : String(item.year),
      isbn: item.isbn ?? '',
      genres: item.genres.join(', '),
      synopsis: item.synopsis ?? '',
    });
    this.editingDetails.set(true);
  }

  protected setDraft(field: keyof DetailsDraft, value: string): void {
    this.draft.update((d) => ({ ...d, [field]: value }));
  }

  /** Checked here too so the messages are in the UI language. */
  protected async saveDetails(): Promise<void> {
    const d = this.draft();
    const title = d.title.trim();
    if (!title) {
      this.error.set('entry.details.errorTitle');
      return;
    }
    const yearText = String(d.year).trim();
    const year = yearText === '' ? null : Number(yearText);
    if (year !== null && (!Number.isInteger(year) || year < 0 || year > 9999)) {
      this.error.set('entry.details.errorYear');
      return;
    }
    const isbnText = d.isbn.trim();
    const isbn = isbnText ? normalizeIsbn(isbnText) : null;
    if (isbnText && !isbn) {
      this.error.set('add.errorIsbn');
      return;
    }
    const id = this.entry()!.id;
    const ok = await this.run(() =>
      this.api.editBookDetails(id, {
        title,
        creators: d.creators.trim() || null,
        year,
        isbn,
        genres: [
          ...new Set(
            d.genres
              .split(',')
              .map((g) => g.trim())
              .filter(Boolean),
          ),
        ],
        synopsis: d.synopsis.trim() || null,
      }),
    );
    if (ok) this.editingDetails.set(false);
  }

  /** Replaces the cover with a file from the device (shared by everyone with the item). */
  protected async uploadCover(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const id = this.entry()!.id;
    if (await this.run(() => this.api.uploadCover(id, file))) this.coverOpen.set(false);
  }

  protected async useCoverUrl(): Promise<void> {
    const url = this.coverUrl().trim();
    if (!url) return;
    const id = this.entry()!.id;
    if (await this.run(() => this.api.coverFromUrl(id, url))) {
      this.coverOpen.set(false);
      this.coverUrl.set('');
    }
  }

  protected async remove(): Promise<void> {
    const e = this.entry()!;
    const ok = await this.dialogs.confirm({
      title: 'entry.remove',
      message: 'entry.confirmRemove',
      params: { title: localTitle(e.item, this.lang()) },
      confirm: 'dialog.remove',
      danger: true,
    });
    if (!ok) return;
    try {
      await this.api.remove(e.id);
      this.router.navigate([shelfUrl(e.item.type)]);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}

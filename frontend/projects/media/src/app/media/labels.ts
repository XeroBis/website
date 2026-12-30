import { IconName } from '@shared';

import { EntryStatus, EntrySummary, EpisodeRef, MediaItem, MediaType, Shelf } from './models';

export const TYPES: MediaType[] = ['book', 'film', 'series', 'webtoon'];

/** Translation keys; show them through `| translate`. */
export const TYPE_LABEL: Record<MediaType, string> = {
  book: 'type.book',
  film: 'type.film',
  series: 'type.series',
  webtoon: 'type.webtoon',
};
export const TYPE_PLURAL: Record<MediaType, string> = {
  book: 'types.book',
  film: 'types.film',
  series: 'types.series',
  webtoon: 'types.webtoon',
};
export const TYPE_ICON: Record<MediaType, IconName> = {
  book: 'book',
  film: 'film',
  series: 'tv',
  webtoon: 'smartphone',
};

/** Where each type is searched (the Add page's "Searching …" line). */
export const TYPE_SOURCE: Record<MediaType, string> = {
  book: 'Google Books',
  film: 'TMDB',
  series: 'TMDB',
  webtoon: 'AniList',
};

/** Books and webtoons are read ("Reading", "Read again"), films and series watched. */
export function isRead(type: MediaType): boolean {
  return type === 'book' || type === 'webtoon';
}

export const STATUSES: EntryStatus[] = ['want', 'in_progress', 'done', 'dropped'];

/** Status wording (a translation key) depends on the type: "Reading" a book, "Watching" a film. */
export function statusLabel(status: EntryStatus, type?: MediaType): string {
  const group = !type ? 'any' : isRead(type) ? 'book' : 'watch';
  return `status.${group}.${status}`;
}

/** The types on each shelf (Bibliothèque: books; Vidéothèque: films and series; Webtoons). */
export const SHELF_TYPES: Record<Shelf, MediaType[]> = {
  books: ['book'],
  videos: ['film', 'series'],
  webtoons: ['webtoon'],
};

export function shelfOf(type: MediaType): Shelf {
  return type === 'book' ? 'books' : type === 'webtoon' ? 'webtoons' : 'videos';
}

/** The shelf page's URL for a type: `/books`, `/videos` or `/webtoons`. */
export function shelfUrl(type: MediaType): string {
  return `/${shelfOf(type)}`;
}

/** Stable hue per catalog item, for the generated cover placeholder and glows. */
export function hue(item: Pick<MediaItem, 'id'>): number {
  return Math.round((item.id * 137.508) % 360);
}

export function episodeLabel(entry: EntrySummary): string | null {
  if (entry.item.type !== 'series' || entry.current_season === null) return null;
  return `S${entry.current_season} · E${entry.current_episode ?? 0}`;
}

/** "Ch. 12" for a webtoon being read. */
export function chapterLabel(entry: EntrySummary): string | null {
  if (entry.item.type !== 'webtoon' || entry.current_chapter === null) return null;
  return `Ch. ${entry.current_chapter}`;
}

/** "S1 · E1–E3, E5" for the episodes of a day, given in order. */
export function episodesLabel(episodes: EpisodeRef[]): string {
  const seasons = new Map<number, [number, number][]>();
  for (const { season, episode } of episodes) {
    const ranges = seasons.get(season) ?? [];
    const last = ranges.at(-1);
    if (last?.[1] === episode - 1) last[1] = episode;
    else ranges.push([episode, episode]);
    seasons.set(season, ranges);
  }
  return [...seasons]
    .map(([season, ranges]) => {
      const parts = ranges.map(([a, b]) => (a === b ? `E${a}` : `E${a}–E${b}`));
      return `S${season} · ${parts.join(', ')}`;
    })
    .join(' ; ');
}

/** "Ch. 61–74" for the chapters of a day. */
export function chaptersLabel({ first, last }: { first: number; last: number }): string {
  return first === last ? `Ch. ${last}` : `Ch. ${first}–${last}`;
}

/** 0-100 for the progress ring, or null when there's nothing to show. */
export function progressPercent(entry: EntrySummary): number | null {
  if (!entry.progress || entry.progress.total === 0) return null;
  return Math.round((entry.progress.watched / entry.progress.total) * 100);
}

/**
 * The volume number in a title: "Vol. 12", "Volume 12", "Tome 12", "T12", "#12",
 * else a trailing number ("One Piece 12"). Null when there's none.
 */
export function volumeFromTitle(title: string): number | null {
  const match =
    /(?:\bvol(?:ume)?\.?|\btome|\bt\.?|#)\s*(\d{1,4})\b/i.exec(title) ??
    /(?:^|\D)(\d{1,4})\s*$/.exec(title);
  return match ? Number(match[1]) : null;
}

/**
 * A series name guessed from a volume's title: what comes before its volume
 * marker ("One Piece, tome 1" → "One Piece"), else the whole title.
 */
export function seriesNameFromTitle(title: string): string {
  const marker = /[\s,.:;–—-]*(?:\bvol(?:ume)?\.?|\btome|\bt\.?|#)\s*\d{1,4}\b.*$/i;
  const name = marker.test(title)
    ? title.replace(marker, '')
    : title.replace(/[\s,.:;–—-]+\d{1,4}\s*$/, '');
  return name.trim() || title.trim();
}

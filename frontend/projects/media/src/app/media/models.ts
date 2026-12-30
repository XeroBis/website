// Mirrors backend/domains/media/schemas.py (`/api/media`).

export type MediaType = 'book' | 'film' | 'series' | 'webtoon';
export type MediaSource = 'tmdb' | 'googlebooks' | 'anilist' | 'manual';
export type EntryStatus = 'want' | 'in_progress' | 'done' | 'dropped';
/** `books` = books, `videos` = films and series, `webtoons` = webtoons. */
export type Shelf = 'books' | 'videos' | 'webtoons';
export type LibrarySort = 'added' | 'title' | 'year' | 'rating' | 'finished';

export interface MediaItem {
  id: number;
  type: MediaType;
  title: string;
  /** French title when the source has one (display: `localTitle`). */
  title_fr: string | null;
  original_title: string | null;
  year: number | null;
  creators: string | null;
  genres: string[];
  synopsis: string | null;
  synopsis_fr: string | null;
  runtime_minutes: number | null;
  isbn: string | null;
  season_episode_counts: number[] | null;
  /** Webtoons: total chapters, when the source knows it. */
  chapter_count: number | null;
  source: MediaSource;
  external_id: string | null;
  has_cover: boolean;
  /** Changes with the cover: part of its URL, which is cached as immutable. */
  updated_at: string;
}

export interface EpisodeRef {
  season: number;
  episode: number;
}

/** A film, a book, an episode or chapters up to one, and the day it was finished. */
export interface Viewing {
  id: number;
  /** Null = unknown. */
  viewed_on: string | null;
  /** Which time through (series and webtoons); `EntrySummary.run` is the current one. */
  run: number;
  season: number | null;
  episode: number | null;
  /** Webtoons: the last chapter read that day. */
  chapter: number | null;
}

export interface EntrySummary {
  id: number;
  status: EntryStatus;
  /** 1-10 = 0.5-5 stars. */
  rating: number | null;
  /** Books only (a paper copy). */
  owned: boolean;
  /** Which time through a series or webtoon; the progress below is about it. */
  run: number;
  current_season: number | null;
  current_episode: number | null;
  /** Webtoons only: last chapter read. */
  current_chapter: number | null;
  /** Series: the next one to watch; null when nothing known is left. */
  next_episode: EpisodeRef | null;
  /** Books only. */
  series_id: number | null;
  series_name: string | null;
  series_volume: number | null;
  added_at: string;
  updated_at: string;
  last_viewed_on: string | null;
  /** Series: episodes; webtoons: chapters. */
  progress: { watched: number; total: number } | null;
  item: MediaItem;
}

export interface EntryDetail extends EntrySummary {
  notes: string | null;
  viewings: Viewing[];
}

export interface SearchResult {
  source: 'tmdb' | 'googlebooks' | 'anilist';
  external_id: string;
  type: MediaType;
  title: string;
  year: number | null;
  creators: string | null;
  thumb_url: string | null;
  /** Google Books only. */
  publisher: string | null;
  /** The edition's language code (`en`, `fr`…), Google Books only. */
  language: string | null;
  isbn: string | null;
  library_entry_id: number | null;
  /** The entry's state, when it's in the library. */
  library_status: EntryStatus | null;
  library_owned: boolean | null;
  /** Books: the entry's series, when it's in the library. */
  library_series_id: number | null;
}

export interface LibraryFilters {
  shelf?: Shelf;
  type?: MediaType | null;
  status?: EntryStatus | null;
  owned?: boolean | null;
  genre?: string | null;
  q?: string | null;
  sort?: LibrarySort;
}

export interface EntryUpdate {
  rating?: number | null;
  notes?: string | null;
  owned?: boolean;
  series_id?: number | null;
  series_volume?: number | null;
}

/** A book's catalog fields, edited by hand (full replace; null = none). */
export interface BookDetailsInput {
  title: string;
  creators: string | null;
  year: number | null;
  isbn: string | null;
  genres: string[];
  synopsis: string | null;
}

/** Films and books only need the day (null = unknown). */
export interface ViewingInput {
  viewed_on: string | null;
  /** Series. */
  episodes?: EpisodeRef[];
  /** Webtoons: the last chapter read. */
  chapter?: number;
}

/** A change to an entry, run by its page (which shows the answer or the error). */
export type EntryRequest = () => Promise<EntryDetail>;

/** How an entry is added (both add routes). */
export interface AddOptions {
  status: EntryStatus;
  /** With status `done`: the read has no date. */
  undated?: boolean;
  owned: boolean;
  series_id?: number | null;
  series_volume?: number | null;
}

export interface BookSeries {
  id: number;
  name: string;
  volumes: number;
  read: number;
  owned: number;
  cover_item: MediaItem | null;
}

export interface BookSeriesDetail extends BookSeries {
  entries: EntrySummary[];
}

export interface JournalEntry {
  date: string;
  /** A film or book, or the day a series or webtoon was finished. */
  finished: boolean;
  episodes: EpisodeRef[];
  chapters: { first: number; last: number } | null;
  entry: EntrySummary;
}

export interface JournalQuery {
  year: number;
  /** 1-12; absent = the whole year. */
  month?: number | null;
  type?: MediaType | null;
}

export type QuickAction = 'start' | 'finish' | 'drop' | 'next-episode' | 'next-chapter';

import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon, LanguageService } from '@shared';

import { FIRST_DAY, today, typedDay } from '../../media/days';
import { MediaApi } from '../../media/media-api';
import { EntryDetail, EntryRequest, EpisodeRef, Viewing } from '../../media/models';

interface Tile extends EpisodeRef {
  /** Its latest viewing in the current run: null = not watched (this time). */
  viewing: Viewing | null;
  /** Its other viewings, latest first. */
  others: Viewing[];
  next: boolean;
}

interface Season {
  number: number;
  /** Null when the catalog doesn't know: the grid then grows as you watch. */
  count: number | null;
  tiles: Tile[];
  watched: number;
  /** The latest date in it, once all of it is watched. */
  finishedOn: string | null;
  done: boolean;
}

const key = (e: EpisodeRef) => `${e.season}-${e.episode}`;
const before = (a: EpisodeRef, b: EpisodeRef) =>
  a.season < b.season || (a.season === b.season && a.episode < b.episode);

/** A series' episodes as a grid per season, each with the day it was watched. */
@Component({
  selector: 'ab-episodes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, Icon, TranslatePipe],
  templateUrl: './episodes.html',
})
export class Episodes {
  private readonly api = inject(MediaApi);
  protected readonly lang = inject(LanguageService).current;

  readonly entry = input.required<EntryDetail>();
  readonly busy = input(false);
  readonly request = output<EntryRequest>();

  protected readonly today = today;
  protected readonly firstDay = FIRST_DAY;
  protected readonly thisYear = String(new Date().getFullYear());

  /** Seasons folded or unfolded by hand; else the one being watched is open. */
  private readonly toggled = signal<Record<number, boolean>>({});
  /** The last season to show, when one past the known ones was asked for. */
  private readonly added = signal(0);
  protected readonly selected = signal<string | null>(null);

  protected readonly seasons = computed((): Season[] => {
    const e = this.entry();
    const byEpisode = new Map<string, Viewing[]>();
    let lastSeason = 1;
    for (const v of e.viewings) {
      if (v.season === null || v.episode === null) continue;
      const k = key({ season: v.season, episode: v.episode });
      byEpisode.set(k, [...(byEpisode.get(k) ?? []), v]);
      lastSeason = Math.max(lastSeason, v.season);
    }
    const counts = e.item.season_episode_counts ?? [];
    const total = Math.max(counts.length, lastSeason, e.next_episode?.season ?? 1, this.added());
    return Array.from({ length: total }, (_, i) => {
      const season = i + 1;
      const count = counts[i] || null;
      const seen = e.viewings.filter((v) => v.season === season).map((v) => v.episode ?? 0);
      const size = count ?? Math.max(0, ...seen) + 1;
      const tiles = Array.from({ length: size }, (_, j): Tile => {
        const ref = { season, episode: j + 1 };
        const all = byEpisode.get(key(ref)) ?? [];
        const viewing = all.find((v) => v.run === e.run) ?? null;
        return {
          ...ref,
          viewing,
          others: all.filter((v) => v !== viewing),
          next: !!e.next_episode && key(e.next_episode) === key(ref),
        };
      });
      const watched = tiles.filter((t) => t.viewing).length;
      const days = tiles.map((t) => t.viewing?.viewed_on ?? '').sort();
      const done = count !== null && watched === count;
      return {
        number: season,
        count,
        tiles,
        watched,
        done,
        finishedOn: done ? days.at(-1) || null : null,
      };
    });
  });

  /** The season open by default: the one being watched, else the last. */
  private readonly current = computed(
    () => this.entry().next_episode?.season ?? this.seasons().length,
  );

  protected isOpen(season: number): boolean {
    return this.toggled()[season] ?? season === this.current();
  }

  protected toggle(season: number): void {
    const open = !this.isOpen(season);
    this.toggled.update((t) => ({ ...t, [season]: open }));
  }

  protected addSeason(): void {
    const season = this.seasons().length + 1;
    this.added.set(season);
    this.toggled.update((t) => ({ ...t, [season]: true }));
  }

  protected readonly key = key;

  /** The watched episode whose date is being edited, in its season's grid. */
  protected editing(season: Season): Tile | null {
    return season.tiles.find((t) => t.viewing && key(t) === this.selected()) ?? null;
  }

  /** The episodes before this one that aren't watched yet. */
  protected missed(tile: EpisodeRef): EpisodeRef[] {
    return this.seasons()
      .filter((s) => s.count !== null || s.number === tile.season)
      .flatMap((s) => s.tiles)
      .filter((t) => !t.viewing && before(t, tile))
      .map(({ season, episode }) => ({ season, episode }));
  }

  /** An unwatched episode was watched today; a watched one opens its date. */
  protected pick(tile: Tile): void {
    if (tile.viewing && this.selected() === key(tile)) {
      this.selected.set(null);
      return;
    }
    this.selected.set(key(tile));
    // Marking the next ones may move the default season: this one stays open.
    this.toggled.update((t) => ({ ...t, [tile.season]: true }));
    if (!tile.viewing) this.watch([tile], today());
  }

  protected watch(episodes: EpisodeRef[], day: string | null): void {
    if (!episodes.length) return;
    this.request.emit(() =>
      this.api.addViewing(this.entry().id, {
        viewed_on: day,
        episodes: episodes.map(({ season, episode }) => ({ season, episode })),
      }),
    );
  }

  protected watchSeason(season: Season, day: string | null): void {
    this.watch(
      season.tiles.filter((t) => !t.viewing),
      day,
    );
  }

  /** Several episodes at once in a season whose count isn't known. */
  protected watchUpTo(season: Season, value: string): void {
    const last = Number(value);
    if (!Number.isInteger(last) || last < 1 || last > 2000) return;
    const seen = new Set(season.tiles.filter((t) => t.viewing).map((t) => t.episode));
    const episodes = Array.from({ length: last }, (_, i) => i + 1).filter((n) => !seen.has(n));
    this.watch(
      episodes.map((episode) => ({ season: season.number, episode })),
      today(),
    );
  }

  protected setDay(viewing: Viewing, value: string): void {
    const day = typedDay(value);
    if (day !== null && day !== viewing.viewed_on) this.update(viewing, day);
  }

  protected update(viewing: Viewing, day: string | null): void {
    this.request.emit(() => this.api.updateViewing(this.entry().id, viewing.id, day));
  }

  protected unwatch(viewing: Viewing): void {
    this.selected.set(null);
    this.request.emit(() => this.api.deleteViewing(this.entry().id, viewing.id));
  }
}

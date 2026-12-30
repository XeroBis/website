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
import { EntryDetail, EntryRequest, Viewing } from '../../media/models';
import { Dialogs } from '../../ui/dialogs';

interface Block {
  first: number;
  last: number;
  read: number;
  size: number;
  percent: number;
  /** The reading that reached its end. */
  finished: Viewing | null;
}

interface Reading {
  viewing: Viewing;
  first: number;
  last: number;
}

const ROWS = 10;
const BLOCK_SIZES = [50, 100, 200, 500, 1000];

/**
 * A webtoon's chapters: how far each block of them is read, and one line per
 * reading day (a date per chapter would be noise past a hundred).
 */
@Component({
  selector: 'ab-chapters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, Icon, TranslatePipe],
  templateUrl: './chapters.html',
})
export class Chapters {
  private readonly api = inject(MediaApi);
  private readonly dialogs = inject(Dialogs);
  protected readonly lang = inject(LanguageService).current;

  readonly entry = input.required<EntryDetail>();
  readonly busy = input(false);
  readonly request = output<EntryRequest>();

  protected readonly today = today;
  protected readonly firstDay = FIRST_DAY;
  protected readonly showAll = signal(false);

  protected readonly current = computed(() => this.entry().current_chapter ?? 0);

  /** Every reading of every run, latest first; each starts after the one before. */
  protected readonly readings = computed((): Reading[] => {
    const lastByRun = new Map<number, number>();
    return this.entry()
      .viewings.filter((v) => v.chapter !== null)
      .sort((a, b) => a.run - b.run || a.chapter! - b.chapter!)
      .map((viewing) => {
        const first = (lastByRun.get(viewing.run) ?? 0) + 1;
        lastByRun.set(viewing.run, viewing.chapter!);
        return { viewing, first, last: viewing.chapter! };
      })
      .reverse();
  });
  protected readonly shown = computed(() =>
    this.showAll() ? this.readings() : this.readings().slice(0, ROWS),
  );

  /** Up to the known total, or to the block being read when it isn't known. */
  protected readonly blocks = computed((): Block[] => {
    const current = this.current();
    const total = this.entry().item.chapter_count;
    const end = Math.max(total ?? 0, current);
    if (end === 0) return [];
    const size = BLOCK_SIZES.find((s) => end / s <= 12) ?? BLOCK_SIZES.at(-1)!;
    const run = this.readings()
      .filter((r) => r.viewing.run === this.entry().run)
      .reverse();
    return Array.from({ length: Math.ceil(end / size) }, (_, i) => {
      const first = i * size + 1;
      const last = total === null ? first + size - 1 : Math.min(first + size - 1, end);
      const read = Math.max(0, Math.min(current, last) - first + 1);
      const length = last - first + 1;
      return {
        first,
        last,
        read,
        size: length,
        percent: (read / length) * 100,
        finished: run.find((r) => r.last >= last)?.viewing ?? null,
      };
    });
  });

  protected read(chapter: string, day: string): void {
    const last = Number(chapter);
    const viewedOn = typedDay(day);
    if (!Number.isInteger(last) || last <= this.current() || viewedOn === null) return;
    this.request.emit(() =>
      this.api.addViewing(this.entry().id, { viewed_on: viewedOn, chapter: last }),
    );
  }

  protected setDay(viewing: Viewing, value: string): void {
    const day = typedDay(value);
    if (day !== null && day !== viewing.viewed_on) this.update(viewing, day);
  }

  protected update(viewing: Viewing, day: string | null): void {
    this.request.emit(() => this.api.updateViewing(this.entry().id, viewing.id, day));
  }

  protected async remove(viewing: Viewing): Promise<void> {
    const ok = await this.dialogs.confirm({
      title: 'entry.deleteDate',
      message: 'entry.confirmDeleteReading',
      confirm: 'dialog.delete',
      danger: true,
    });
    if (ok) this.request.emit(() => this.api.deleteViewing(this.entry().id, viewing.id));
  }
}

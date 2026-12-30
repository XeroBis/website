import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { FIRST_DAY, today, typedDay } from '../../media/days';
import { isRead } from '../../media/labels';
import { MediaApi } from '../../media/media-api';
import { EntryDetail, EntryRequest, Viewing } from '../../media/models';
import { Dialogs } from '../../ui/dialogs';

/**
 * The days a film or a book was finished, each one editable, and a field to
 * add one. For a series or webtoon, only the times recorded as a whole.
 */
@Component({
  selector: 'ab-dates',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    <h2 class="section-title">
      {{ (read() ? 'entry.readOn' : 'entry.watchedOn') | translate }}
      <small>{{ whole().length }}</small>
    </h2>
    @if (whole().length) {
      <ul class="dates">
        @for (v of whole(); track v.id) {
          <li>
            <input
              #day
              class="field day"
              type="date"
              [min]="firstDay"
              [max]="today()"
              [value]="v.viewed_on ?? ''"
              [attr.aria-label]="'entry.date' | translate"
              (change)="setDay(v, day.value)"
            />
            @if (v.viewed_on === null) {
              <span class="muted">{{ 'entry.dateUnknown' | translate }}</span>
            } @else {
              <button
                type="button"
                class="btn ghost small"
                [disabled]="busy()"
                (click)="update(v, null)"
              >
                {{ 'entry.noDate' | translate }}
              </button>
            }
            <button
              type="button"
              class="btn danger small end"
              [disabled]="busy()"
              [attr.aria-label]="'entry.deleteDate' | translate"
              (click)="remove(v)"
            >
              <ab-icon name="x" />
            </button>
          </li>
        }
      </ul>
    } @else {
      <p class="muted small">{{ (read() ? 'entry.noReads' : 'entry.noWatches') | translate }}</p>
    }
    @if (canAdd()) {
      <form class="add-date" (submit)="$event.preventDefault(); add(newDay.value)">
        <input
          #newDay
          class="field day"
          type="date"
          name="day"
          required
          [min]="firstDay"
          [max]="today()"
          [value]="today()"
          [attr.aria-label]="'entry.date' | translate"
        />
        <button type="submit" class="btn soft" [disabled]="busy()">
          <ab-icon name="plus" /> {{ 'entry.addDate' | translate }}
        </button>
        <button type="button" class="btn ghost" [disabled]="busy()" (click)="add(null)">
          {{ 'entry.addNoDate' | translate }}
        </button>
      </form>
    }
  `,
})
export class Dates {
  private readonly api = inject(MediaApi);
  private readonly dialogs = inject(Dialogs);

  readonly entry = input.required<EntryDetail>();
  readonly busy = input(false);
  readonly request = output<EntryRequest>();

  protected readonly today = today;
  protected readonly firstDay = FIRST_DAY;
  protected readonly read = computed(() => isRead(this.entry().item.type));
  protected readonly canAdd = computed(() => ['film', 'book'].includes(this.entry().item.type));
  protected readonly whole = computed(() =>
    this.entry().viewings.filter((v) => v.episode === null && v.chapter === null),
  );

  protected add(value: string | null): void {
    const day = value === null ? null : typedDay(value);
    if (value !== null && day === null) return;
    this.request.emit(() => this.api.addViewing(this.entry().id, { viewed_on: day }));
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
      message: 'entry.confirmDeleteDate',
      confirm: 'dialog.delete',
      danger: true,
    });
    if (ok) this.request.emit(() => this.api.deleteViewing(this.entry().id, viewing.id));
  }
}

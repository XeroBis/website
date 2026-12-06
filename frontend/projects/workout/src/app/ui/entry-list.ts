import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { Icon, LanguageService } from '@shared';

import { formatVolume, SetSummary, setParts, setsVolume, summarizeSets } from '../workout/format';
import { CircuitEntry, Entry, Exercise, ExerciseEntry } from '../workout/models';
import { EquipmentLine } from './equipment-line';

interface ExerciseRow {
  entry: ExerciseEntry;
  summary: SetSummary;
  text: string;
  volume: string;
  /** Each set on its own, for the detail of sets that differ. */
  chips: string[];
}

type Block =
  | { kind: 'exercise'; id: number; row: ExerciseRow }
  | { kind: 'circuit'; id: number; circuit: CircuitEntry; rows: ExerciseRow[] };

/**
 * Read-only entries of a workout, template or saved circuit: one row per
 * exercise, identical sets merged (`8 × 12 reps @ 40 kg`); sets that differ
 * read first → last and open as chips.
 */
@Component({
  selector: 'ab-entry-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EquipmentLine, Icon, NgTemplateOutlet, TranslatePipe],
  template: `
    <div class="entry-heads" aria-hidden="true">
      <span>{{ 'entries.exercise' | translate }}</span>
      <span>{{ 'entries.sets' | translate }}</span>
      <span class="entry-volume">{{ 'entries.volume' | translate }}</span>
    </div>
    @for (block of blocks(); track block.id) {
      @if (block.kind === 'circuit') {
        @let c = block.circuit;
        <div class="circuit-block" data-type="circuit">
          <div class="circuit-head">
            <span class="badge" data-type="circuit">{{ 'type.circuit' | translate }}</span>
            @if (c.name) {
              <strong>{{ c.name }}</strong>
            }
            @if (c.duration_minutes) {
              <span class="muted">{{
                'workouts.minutes' | translate: { n: c.duration_minutes }
              }}</span>
            }
            @if (c.rounds) {
              <span class="muted">{{ 'workouts.rounds' | translate: { n: c.rounds } }}</span>
            }
          </div>
          @for (r of block.rows; track r.entry.id) {
            <ng-container *ngTemplateOutlet="row; context: { $implicit: r }" />
          }
        </div>
      } @else {
        <ng-container *ngTemplateOutlet="row; context: { $implicit: block.row }" />
      }
    }
    <ng-template #row let-r>
      @let isOpen = open().has(r.entry.id);
      <div class="entry-row" [class.highlight]="r.entry.exercise_id === highlight()">
        <span class="entry-name">
          <button type="button" class="link" (click)="exerciseClicked.emit(r.entry.exercise)">
            {{ r.entry.exercise.name }}
          </button>
          <span class="badge" [attr.data-type]="r.entry.exercise.type">{{
            'type.' + r.entry.exercise.type | translate
          }}</span>
          <ab-equipment-line [equipments]="r.entry.equipments" [values]="r.entry.setting_values" />
        </span>
        <span class="entry-sets">
          @if (!r.summary.same) {
            <b>{{ 'set.count' | translate: { n: r.summary.count } }}</b> ·
          } @else if (r.summary.count > 1) {
            <b>{{ r.summary.count }} ×</b>
          }
          {{ r.text }}
        </span>
        <span class="entry-volume">{{ r.volume }}</span>
        @if (!r.summary.same) {
          <button
            type="button"
            class="icon-btn entry-toggle"
            [attr.aria-expanded]="isOpen"
            [attr.aria-label]="'entries.showSets' | translate: { name: r.entry.exercise.name }"
            [title]="'entries.showSets' | translate: { name: r.entry.exercise.name }"
            (click)="toggle(r.entry.id)"
          >
            <ab-icon [name]="isOpen ? 'chevron-down' : 'chevron-right'" />
          </button>
        }
        @if (isOpen) {
          <div class="set-chips">
            @for (chip of r.chips; track $index) {
              <span class="set-chip"
                ><span class="set-chip-n">{{ $index + 1 }}</span> {{ chip }}</span
              >
            }
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class EntryList {
  readonly entries = input.required<Entry[]>();
  /** An exercise to highlight (the workouts list's exercise filter). */
  readonly highlight = input<number | null>(null);
  readonly exerciseClicked = output<Exercise>();

  private readonly translate = inject(TranslateService);
  private readonly lang = inject(LanguageService).current;
  /** Rows whose differing sets are shown one by one. */
  protected readonly open = signal(new Set<number>());

  protected readonly blocks = computed<Block[]>(() => {
    this.lang(); // re-render on language change
    const labels = {
      reps: this.translate.instant('set.reps'),
      difficulty: this.translate.instant('set.difficulty'),
    };
    const toRow = (entry: ExerciseEntry): ExerciseRow => {
      const summary = summarizeSets(entry.sets, labels);
      const volume = setsVolume(entry.sets);
      return {
        entry,
        summary,
        text: summary.parts.join(' · ') || '—',
        volume: volume ? formatVolume(volume) : '—',
        chips: summary.same ? [] : entry.sets.map((s) => setParts(s, labels).join(' · ') || '—'),
      };
    };
    return this.entries().map((e) =>
      e.type === 'circuit'
        ? { kind: 'circuit', id: e.id, circuit: e, rows: e.exercises.map(toRow) }
        : { kind: 'exercise', id: e.id, row: toRow(e) },
    );
  });

  protected toggle(id: number): void {
    this.open.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
}

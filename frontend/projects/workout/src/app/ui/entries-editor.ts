import { CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { Icon, LanguageService } from '@shared';

import { summarizeSets } from '../workout/format';
import {
  Equipment,
  Exercise,
  SET_FIELDS,
  SavedCircuit,
  SetField,
  SetValues,
  SettingValueInput,
} from '../workout/models';
import {
  CircuitRow,
  ExerciseRow,
  Row,
  blankCircuit,
  blankExercise,
  circuitRow,
  initialFields,
  move,
  rowsFromSavedCircuit,
  rowSettingValues,
  setSettingValue,
  toggleEquipment,
  toggleField,
} from '../workout/rows';
import { EquipmentChips } from './equipment-chips';
import { EquipmentLine } from './equipment-line';
import { ExercisePicker } from './exercise-picker';
import { SettingChange, SettingFields } from './setting-fields';

/** Input step and minimum of each set field (− / + always change it by 1). */
const FIELD_INPUT: Record<SetField, { step: number; min: number }> = {
  reps: { step: 1, min: 1 },
  weight_kg: { step: 0.5, min: 0 },
  duration_s: { step: 1, min: 1 },
  distance_m: { step: 1, min: 0 },
  speed_kmh: { step: 0.1, min: 0 },
  difficulty: { step: 0.5, min: 0 },
};

/** An entry of the list on the left, with its circuit when it is a member. */
interface Item {
  row: Row;
  circuit: CircuitRow | null;
}

/**
 * Editor E: the entries as a list on the left (as on the cards), the selected
 * one on the right (its exercise and a table of its sets, or a circuit's
 * fields). On phones, the list, then the selected entry full screen. Used by
 * the workout, template and saved-circuit forms; with `circuits` false it
 * edits a flat list of exercises.
 */
@Component({
  selector: 'ab-entries-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkDrag,
    CdkDropList,
    EquipmentChips,
    EquipmentLine,
    SettingFields,
    ExercisePicker,
    FormsModule,
    Icon,
    TranslatePipe,
  ],
  template: `
    <div class="editor" [attr.data-view]="view()">
      <nav class="editor-list" [attr.aria-label]="'editor.exercises' | translate">
        <div cdkDropList [cdkDropListData]="rows()" (cdkDropListDropped)="dropRow($event)">
          @for (row of rows(); track row.key; let i = $index) {
            <div class="editor-drag" cdkDrag [cdkDragStartDelay]="{ touch: 250, mouse: 0 }">
              <button
                type="button"
                class="editor-item"
                [class.selected]="row.key === selectedKey()"
                [attr.aria-current]="row.key === selectedKey()"
                [attr.aria-keyshortcuts]="'Alt+ArrowUp Alt+ArrowDown'"
                [title]="'editor.reorderHint' | translate"
                (click)="select(row.key)"
                (keydown)="keyMove($event, rows(), i, null)"
              >
                <ab-icon name="grip" class="item-grip" />
                @if (row.kind === 'circuit') {
                  <span class="item-line">
                    <span class="badge" data-type="circuit">{{ 'type.circuit' | translate }}</span>
                    <span class="item-name">{{ row.name || ('type.circuit' | translate) }}</span>
                  </span>
                  <span class="item-sum">
                    @if (row.rounds) {
                      {{ 'workouts.rounds' | translate: { n: row.rounds } }}
                    }
                    @if (row.duration_minutes) {
                      · {{ 'workouts.minutes' | translate: { n: row.duration_minutes } }}
                    }
                  </span>
                } @else {
                  <span class="item-line">
                    <span class="item-name" [class.muted]="!row.exercise">{{
                      row.exercise?.name ?? ('editor.pickExercise' | translate)
                    }}</span>
                    @if (row.exercise) {
                      <span class="badge" [attr.data-type]="row.exercise.type">{{
                        'type.' + row.exercise.type | translate
                      }}</span>
                    }
                  </span>
                  <ab-equipment-line
                    class="item-equip"
                    [equipments]="ticked().get(row.key) ?? []"
                    [values]="settingValues().get(row.key) ?? []"
                  />
                  <span class="item-sum">{{ summaries().get(row.key) }}</span>
                }
              </button>
              @if (row.kind === 'circuit') {
                <div
                  class="editor-members"
                  cdkDropList
                  [cdkDropListData]="row.rows"
                  (cdkDropListDropped)="dropMember(row, $event)"
                >
                  @for (m of row.rows; track m.key; let j = $index) {
                    <button
                      type="button"
                      class="editor-item member"
                      cdkDrag
                      [cdkDragStartDelay]="{ touch: 250, mouse: 0 }"
                      [class.selected]="m.key === selectedKey()"
                      [attr.aria-current]="m.key === selectedKey()"
                      [attr.aria-keyshortcuts]="'Alt+ArrowUp Alt+ArrowDown'"
                      [title]="'editor.reorderHint' | translate"
                      (click)="select(m.key)"
                      (keydown)="keyMove($event, row.rows, j, row)"
                    >
                      <ab-icon name="grip" class="item-grip" />
                      <span class="item-line">
                        <span class="item-name" [class.muted]="!m.exercise">{{
                          m.exercise?.name ?? ('editor.pickExercise' | translate)
                        }}</span>
                      </span>
                      <ab-equipment-line
                        class="item-equip"
                        [equipments]="ticked().get(m.key) ?? []"
                        [values]="settingValues().get(m.key) ?? []"
                      />
                      <span class="item-sum">{{ summaries().get(m.key) }}</span>
                    </button>
                  }
                </div>
              }
            </div>
          }
        </div>
      </nav>

      <section class="editor-panel" [attr.aria-label]="'editor.selected' | translate">
        <div class="panel-nav">
          <button type="button" class="btn ghost sm" (click)="view.set('list')">
            <ab-icon name="chevron-left" /> {{ 'editor.exercises' | translate }}
          </button>
          <span class="push"></span>
          <button
            type="button"
            class="icon-btn"
            [attr.aria-label]="'editor.previous' | translate"
            [disabled]="position().index <= 0"
            (click)="step(-1)"
          >
            <ab-icon name="chevron-left" />
          </button>
          <span class="muted tabular">{{ position().index + 1 }} / {{ position().total }}</span>
          <button
            type="button"
            class="icon-btn"
            [attr.aria-label]="'editor.next' | translate"
            [disabled]="position().index >= position().total - 1"
            (click)="step(1)"
          >
            <ab-icon name="chevron-right" />
          </button>
        </div>

        @if (selected(); as item) {
          @if (item.row.kind === 'circuit') {
            @let c = item.row;
            <div class="panel-head">
              <span class="badge" data-type="circuit">{{ 'type.circuit' | translate }}</span>
              <button
                type="button"
                class="icon-btn danger push"
                [attr.aria-label]="'editor.removeCircuit' | translate"
                [title]="'editor.removeCircuit' | translate"
                (click)="remove(item)"
              >
                <ab-icon name="trash" />
              </button>
            </div>
            <div class="circuit-fields">
              <label
                >{{ 'editor.circuitName' | translate }}
                <input type="text" maxlength="100" [(ngModel)]="c.name" (ngModelChange)="touch()" />
              </label>
              <label
                >{{ 'editor.circuitDuration' | translate }}
                <input
                  type="number"
                  min="1"
                  max="1440"
                  [(ngModel)]="c.duration_minutes"
                  (ngModelChange)="touch()"
                />
              </label>
              <label
                >{{ 'editor.circuitRounds' | translate }}
                <input
                  type="number"
                  min="1"
                  max="1000"
                  [(ngModel)]="c.rounds"
                  (ngModelChange)="touch()"
                />
              </label>
            </div>
            <button type="button" class="btn ghost sm" (click)="addMember(c)">
              <ab-icon name="plus" /> {{ 'editor.addToCircuit' | translate }}
            </button>
          } @else {
            @let r = item.row;
            <div class="panel-head">
              <ab-exercise-picker
                class="grow"
                [exercises]="exercises()"
                [value]="r.exercise"
                (picked)="pickExercise(r, $event)"
              />
              @if (r.exercise) {
                <span class="badge" [attr.data-type]="r.exercise.type">{{
                  'type.' + r.exercise.type | translate
                }}</span>
              }
              @if (!item.circuit || item.circuit.rows.length > 1) {
                <button
                  type="button"
                  class="icon-btn danger"
                  [attr.aria-label]="'editor.removeExercise' | translate"
                  [title]="'editor.removeExercise' | translate"
                  (click)="remove(item)"
                >
                  <ab-icon name="trash" />
                </button>
              }
            </div>
            @if (r.exercise) {
              <ab-equipment-chips
                [options]="r.exercise.equipments"
                [selected]="ticked().get(r.key) ?? []"
                (toggled)="toggleEquipment(r, $event)"
              />
              <ab-setting-fields
                [equipments]="ticked().get(r.key) ?? []"
                [values]="settingValues().get(r.key) ?? []"
                (changed)="setSetting(r, $event)"
              />
            }
            <div class="field-chips" role="group" [attr.aria-label]="'editor.columns' | translate">
              <span class="muted">{{ 'editor.columns' | translate }}</span>
              @for (field of allFields; track field) {
                <button
                  type="button"
                  class="chip"
                  [attr.aria-pressed]="r.fields.includes(field)"
                  (click)="toggle(r, field)"
                >
                  {{ 'fieldShort.' + field | translate }}
                </button>
              }
            </div>
            <div class="sets-table" [class.wide]="r.fields.length > 2">
              <div class="sets-scroll">
                <div
                  class="st-row st-head"
                  [style.--cols]="r.fields.length"
                  role="group"
                  [attr.aria-label]="'editor.sets' | translate"
                >
                  <span class="st-num">{{ 'editor.setNo' | translate }}</span>
                  @for (field of r.fields; track field) {
                    <span>{{ 'fieldShort.' + field | translate }}</span>
                  }
                  <span></span>
                </div>
                @for (set of r.sets; track $index; let s = $index) {
                  <div class="st-row" [style.--cols]="r.fields.length">
                    <span class="st-num">{{ s + 1 }}</span>
                    @for (field of r.fields; track field) {
                      <span class="st-cell">
                        <button
                          type="button"
                          class="nudge"
                          tabindex="-1"
                          [attr.aria-label]="'editor.decrease' | translate"
                          (click)="nudge(set, field, -1)"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          inputmode="decimal"
                          [step]="fieldInput[field].step"
                          [min]="fieldInput[field].min"
                          [attr.aria-label]="
                            ('field.' + field | translate) +
                            ', ' +
                            ('set.n' | translate: { n: s + 1 })
                          "
                          [(ngModel)]="set[field]"
                          (ngModelChange)="touch()"
                        />
                        <button
                          type="button"
                          class="nudge"
                          tabindex="-1"
                          [attr.aria-label]="'editor.increase' | translate"
                          (click)="nudge(set, field, 1)"
                        >
                          +
                        </button>
                      </span>
                    }
                    <span class="st-cell st-remove">
                      @if (r.sets.length > 1) {
                        <button
                          type="button"
                          class="icon-btn"
                          [attr.aria-label]="('editor.removeSet' | translate) + ' ' + (s + 1)"
                          (click)="removeSet(r, s)"
                        >
                          <ab-icon name="x" />
                        </button>
                      }
                    </span>
                  </div>
                }
              </div>
              <button type="button" class="st-add" (click)="addSet(r)">
                <ab-icon name="plus" /> {{ 'editor.addSet' | translate }}
                <span class="muted">{{ 'editor.addSetHint' | translate }}</span>
              </button>
            </div>
            @if (r.sets.length > 1) {
              <button type="button" class="btn ghost sm" (click)="copyFirst(r)">
                <ab-icon name="copy" /> {{ 'editor.copyFirst' | translate }}
              </button>
            }
          }
        }
      </section>
    </div>

    <div class="editor-actions">
      <button type="button" class="btn ghost" (click)="add(blank())">
        <ab-icon name="plus" /> {{ 'editor.addExercise' | translate }}
      </button>
      @if (circuits()) {
        <button type="button" class="btn ghost" (click)="add(blankCircuit())">
          <ab-icon name="repeat" /> {{ 'editor.addCircuit' | translate }}
        </button>
      }
      @if (savedCircuits().length) {
        <label class="inline"
          >{{ 'editor.insertCircuit' | translate }}
          <select #pick (change)="insert(+pick.value); pick.value = ''">
            <option value="">—</option>
            @for (c of savedCircuits(); track c.id) {
              <option [value]="c.id">{{ c.name }}</option>
            }
          </select>
        </label>
      }
      <ng-content />
    </div>
  `,
})
export class EntriesEditor {
  readonly rows = model.required<Row[]>();
  readonly exercises = input.required<Exercise[]>();
  readonly savedCircuits = input<SavedCircuit[]>([]);
  /** False for a saved circuit: a flat list of exercises. */
  readonly circuits = input(true);

  private readonly translate = inject(TranslateService);
  private readonly lang = inject(LanguageService).current;

  protected readonly fieldInput = FIELD_INPUT;
  protected readonly allFields = SET_FIELDS;
  protected readonly blank = blankExercise;
  protected readonly blankCircuit = blankCircuit;

  /** Phones only: the list, or the selected entry full screen. */
  protected readonly view = signal<'list' | 'panel'>('list');

  /** Every entry in list order, circuit members right after their circuit. */
  private readonly items = computed<Item[]>(() =>
    this.rows().flatMap((row): Item[] =>
      row.kind === 'circuit'
        ? [{ row, circuit: null }, ...row.rows.map((m) => ({ row: m, circuit: row }))]
        : [{ row, circuit: null }],
    ),
  );

  /** The selected entry's key: kept while it exists, else the first entry. */
  protected readonly selectedKey = linkedSignal<Item[], number | null>({
    source: this.items,
    computation: (items, previous) =>
      previous && items.some((it) => it.row.key === previous.value)
        ? previous.value
        : (items[0]?.row.key ?? null),
  });

  protected readonly selected = computed(
    () => this.items().find((it) => it.row.key === this.selectedKey()) ?? null,
  );

  protected readonly position = computed(() => ({
    index: this.items().findIndex((it) => it.row.key === this.selectedKey()),
    total: this.items().length,
  }));

  /** Each exercise row's one-line sets summary, as on the cards. */
  protected readonly summaries = computed(() => {
    this.lang(); // re-render on language change
    const labels = {
      reps: this.translate.instant('set.reps'),
      difficulty: this.translate.instant('set.difficulty'),
    };
    const out = new Map<number, string>();
    for (const { row } of this.items()) {
      if (row.kind !== 'exercise') continue;
      const s = summarizeSets(row.sets, labels);
      const text = s.parts.join(' · ') || '—';
      out.set(
        row.key,
        s.same
          ? s.count > 1
            ? `${s.count} × ${text}`
            : text
          : `${this.translate.instant('set.count', { n: s.count })} · ${text}`,
      );
    }
    return out;
  });

  /** Each exercise row's ticked equipment, for the list. */
  protected readonly ticked = computed(() => {
    const out = new Map<number, Equipment[]>();
    for (const { row } of this.items()) {
      if (row.kind !== 'exercise' || !row.exercise) continue;
      out.set(
        row.key,
        row.exercise.equipments.filter((eq) => row.equipmentIds.includes(eq.id)),
      );
    }
    return out;
  });

  /** Each exercise row's setting values, for the fields and the list. */
  protected readonly settingValues = computed(() => {
    const out = new Map<number, SettingValueInput[]>();
    for (const { row } of this.items())
      if (row.kind === 'exercise') out.set(row.key, rowSettingValues(row));
    return out;
  });

  /** Rows are edited in place; this publishes the change (summaries, totals, the form). */
  protected touch(): void {
    this.rows.set([...this.rows()]);
  }

  protected select(key: number): void {
    this.selectedKey.set(key);
    this.view.set('panel');
  }

  protected step(by: -1 | 1): void {
    const next = this.items()[this.position().index + by];
    if (next) this.selectedKey.set(next.row.key);
  }

  protected dropRow(event: CdkDragDrop<Row[]>): void {
    const rows = [...this.rows()];
    moveItemInArray(rows, event.previousIndex, event.currentIndex);
    this.rows.set(rows);
  }

  protected dropMember(circuit: CircuitRow, event: CdkDragDrop<ExerciseRow[]>): void {
    const members = [...circuit.rows];
    moveItemInArray(members, event.previousIndex, event.currentIndex);
    circuit.rows = members;
    this.touch();
  }

  /** Alt + ↑ / ↓ on an entry moves it (the keyboard way to drag). */
  protected keyMove(
    event: KeyboardEvent,
    list: Row[],
    i: number,
    circuit: CircuitRow | null,
  ): void {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const moved = move(list, i, event.key === 'ArrowUp' ? -1 : 1);
    if (circuit) {
      circuit.rows = moved as ExerciseRow[];
      this.touch();
    } else {
      this.rows.set(moved);
    }
  }

  protected pickExercise(row: ExerciseRow, ex: Exercise): void {
    const changedType = row.exercise?.type !== ex.type;
    // Equipment ticked belongs to the exercise picked before.
    if (row.exercise?.id !== ex.id) {
      row.equipmentIds = [];
      row.settingValues = {};
    }
    row.exercise = ex;
    // A fresh row gets sensible starting values and columns for its type.
    if (changedType && row.sets.length === 1 && !Object.keys(row.sets[0]).length) {
      row.sets = [ex.type === 'cardio' ? { duration_s: 60 } : { reps: 10, weight_kg: 0 }];
      row.fields = initialFields(ex.type, row.sets);
    }
    this.touch();
  }

  protected toggleEquipment(row: ExerciseRow, id: number): void {
    toggleEquipment(row, id);
    this.touch();
  }

  protected setSetting(row: ExerciseRow, change: SettingChange): void {
    setSettingValue(row, change.settingId, change.value);
    this.touch();
  }

  protected toggle(row: ExerciseRow, field: SetField): void {
    toggleField(row, field);
    this.touch();
  }

  protected nudge(set: SetValues, field: SetField, by: -1 | 1): void {
    const next = Math.round(((set[field] ?? 0) + by) * 100) / 100;
    set[field] = Math.max(FIELD_INPUT[field].min, next);
    this.touch();
  }

  protected addSet(row: ExerciseRow): void {
    row.sets = [...row.sets, { ...(row.sets.at(-1) ?? {}) }];
    this.touch();
  }

  protected removeSet(row: ExerciseRow, i: number): void {
    row.sets = row.sets.filter((_, j) => j !== i);
    this.touch();
  }

  protected copyFirst(row: ExerciseRow): void {
    row.sets = row.sets.map(() => ({ ...row.sets[0] }));
    this.touch();
  }

  protected add(row: Row): void {
    // Replace a single untouched blank row rather than adding after it.
    const current = this.rows();
    const untouched =
      current.length === 1 && current[0].kind === 'exercise' && !current[0].exercise;
    this.rows.set(untouched ? [row] : [...current, row]);
    this.select(row.key);
  }

  protected insert(id: number): void {
    const saved = this.savedCircuits().find((c) => c.id === id);
    if (!saved) return;
    if (this.circuits()) this.add(circuitRow(saved));
    else this.rows.set([...this.rows(), ...rowsFromSavedCircuit(saved)]);
  }

  protected addMember(circuit: CircuitRow): void {
    const member = blankExercise();
    circuit.rows = [...circuit.rows, member];
    this.touch();
    this.select(member.key);
  }

  protected remove(item: Item): void {
    if (item.circuit) {
      const circuit = item.circuit;
      circuit.rows = circuit.rows.filter((r) => r !== item.row);
      this.touch();
    } else {
      this.rows.set(this.rows().filter((r) => r !== item.row));
    }
    this.view.set('list');
  }
}

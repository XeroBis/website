import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { exercisesEquipments, matchesEquipment, matchesExercise } from '../workout/format';
import { Equipment, Exercise } from '../workout/models';
import { EquipmentChips } from './equipment-chips';

/**
 * Type-ahead over the catalog (names and muscles, every word must match), with
 * an equipment filter behind a button in the input.
 */
@Component({
  selector: 'ab-exercise-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EquipmentChips, Icon, TranslatePipe],
  template: `
    <div
      class="picker"
      [class.filterable]="equipment().length"
      (focusout)="leave($event)"
      (keydown.escape)="escape()"
    >
      <input
        #search
        type="text"
        autocomplete="off"
        [value]="text()"
        [placeholder]="'editor.search' | translate"
        [attr.aria-label]="'editor.exercise' | translate"
        (input)="text.set($any($event.target).value); open.set(true)"
        (focus)="open.set(true)"
        (keydown.enter)="$event.preventDefault(); matches()[0] && pick(matches()[0])"
      />
      @if (equipment().length) {
        <!-- mousedown prevented so the list isn't closed before the click (toggleFilter moves the focus). -->
        <button
          #filter
          type="button"
          class="picker-filter"
          data-testid="picker-filter"
          [class.active]="selectedEquipment().length"
          [attr.aria-expanded]="open() && showEquipment()"
          [attr.aria-label]="'equipment.filter' | translate"
          [title]="'equipment.filter' | translate"
          (mousedown)="$event.preventDefault()"
          (click)="toggleFilter(filter)"
        >
          <ab-icon name="filter" />
          @if (selectedEquipment().length) {
            <span>{{ selectedEquipment().length }}</span>
          }
        </button>
      }
      @if (open() && (matches().length || showEquipment())) {
        <div class="picker-pop" [class.with-filter]="showEquipment()">
          @if (showEquipment()) {
            <ab-equipment-chips
              label="equipment.filter"
              hint="equipment.filterNone"
              [options]="equipment()"
              [selected]="selectedEquipment()"
              (toggled)="toggleEquipment($event)"
              (mousedown)="$event.preventDefault()"
            />
          }
          @if (matches().length) {
            <ul class="picker-list" role="listbox">
              @for (ex of matches(); track ex.id) {
                <li
                  role="option"
                  [attr.aria-selected]="ex.id === value()?.id"
                  (mousedown)="pick(ex)"
                >
                  {{ ex.name }}
                  <span class="badge" [attr.data-type]="ex.type">{{
                    'type.' + ex.type | translate
                  }}</span>
                </li>
              }
            </ul>
          } @else {
            <p class="empty">{{ 'exercises.emptyFilter' | translate }}</p>
          }
        </div>
      }
    </div>
  `,
})
export class ExercisePicker {
  readonly exercises = input.required<Exercise[]>();
  readonly value = input<Exercise | null>(null);
  readonly picked = output<Exercise>();

  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  protected readonly text = linkedSignal(() => this.value()?.name ?? '');
  protected readonly open = signal(false);
  protected readonly showEquipment = signal(false);
  private readonly equipmentIds = signal<number[]>([]);
  protected readonly equipment = computed(() => exercisesEquipments(this.exercises()));
  protected readonly selectedEquipment = computed<Equipment[]>(() =>
    this.equipment().filter((eq) => this.equipmentIds().includes(eq.id)),
  );
  protected readonly matches = computed(() => {
    // Showing the chosen one's name: list everything again.
    const q = this.text() === this.value()?.name ? '' : this.text();
    return this.exercises().filter(
      (e) => matchesExercise(e, q) && matchesEquipment(e, this.selectedEquipment()),
    );
  });

  protected pick(ex: Exercise): void {
    this.text.set(ex.name);
    this.open.set(false);
    this.picked.emit(ex);
  }

  /** Shows the chips (opening the list with them), or hides them. */
  protected toggleFilter(button: HTMLElement): void {
    // Focus in the picker is what closes it on leaving; not the input, which opens a phone's keyboard.
    button.focus();
    const show = !(this.open() && this.showEquipment());
    this.showEquipment.set(show);
    if (show) this.open.set(true);
  }

  protected toggleEquipment(id: number): void {
    this.equipmentIds.update((ids) =>
      ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id],
    );
  }

  /** Closes once the focus is out of the whole picker, not when it moves to the filter. */
  protected leave(event: FocusEvent): void {
    const picker = event.currentTarget as HTMLElement;
    if (!picker.contains(event.relatedTarget as Node | null)) this.open.set(false);
  }

  protected escape(): void {
    // Focusing the input opens the list: close after.
    this.search().nativeElement.focus();
    this.open.set(false);
  }
}

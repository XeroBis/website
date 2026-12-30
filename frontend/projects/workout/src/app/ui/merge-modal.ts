import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { WorkoutApi, errorMessage } from '../workout/api';
import { Exercise } from '../workout/models';
import { ExercisePicker } from './exercise-picker';
import { Modal } from './modal';

/** Admin: merge `source` into another exercise, after showing how many entries will move. */
@Component({
  selector: 'ab-merge-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExercisePicker, Modal, TranslatePipe],
  template: `
    <ab-modal
      [heading]="'exercises.mergeTitle' | translate: { name: source().name }"
      (closed)="closed.emit()"
    >
      <div class="stack merge-form">
        <div class="field">
          <span>{{ 'exercises.mergeTarget' | translate }}</span>
          <ab-exercise-picker
            [exercises]="targets()"
            [value]="target()"
            (picked)="target.set($event)"
          />
        </div>
        @if (target(); as t) {
          @if (usage.value(); as u) {
            <p data-testid="merge-moves">
              {{
                'exercises.mergeMoves'
                  | translate
                    : {
                        workouts: u.workouts,
                        templates: u.templates,
                        circuits: u.circuits,
                        target: t.name,
                        name: source().name,
                      }
              }}
            </p>
          }
        }
        @if (error(); as e) {
          <p class="error">{{ e | translate }}</p>
        }
        <div class="fields">
          <button type="button" class="btn ghost" (click)="closed.emit()">
            {{ 'common.cancel' | translate }}
          </button>
          <button
            type="button"
            class="btn danger"
            data-testid="merge-confirm"
            [disabled]="!target() || !usage.hasValue() || busy()"
            (click)="merge()"
          >
            {{ (busy() ? 'exercises.merging' : 'exercises.mergeConfirm') | translate }}
          </button>
        </div>
      </div>
    </ab-modal>
  `,
})
export class MergeModal {
  private readonly api = inject(WorkoutApi);
  readonly source = input.required<Exercise>();
  readonly exercises = input.required<Exercise[]>();
  readonly closed = output<void>();
  readonly merged = output<Exercise>();

  protected readonly targets = computed(() =>
    this.exercises().filter((e) => e.id !== this.source().id),
  );
  protected readonly target = signal<Exercise | null>(null);
  protected readonly usage = resource({
    params: () => this.source().id,
    loader: ({ params: id }) => this.api.exerciseUsage(id),
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async merge(): Promise<void> {
    const target = this.target();
    if (!target) return;
    this.busy.set(true);
    try {
      this.merged.emit(await this.api.mergeExercise(this.source().id, target.id));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { Equipment } from '../workout/models';

/**
 * The equipment used on an entry: one toggle chip per equipment of its
 * exercise (none ticked = not specified). Shows nothing when the exercise
 * has no equipment.
 */
@Component({
  selector: 'ab-equipment-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    @if (options().length) {
      <div class="equip-chips" role="group" [attr.aria-label]="'equipment.used' | translate">
        <span class="equip-chips-label">{{ 'equipment.label' | translate }}</span>
        @for (eq of options(); track eq.id) {
          @let on = selectedIds().has(eq.id);
          <button
            type="button"
            class="equip-chip"
            [attr.aria-pressed]="on"
            [disabled]="disabled()"
            (click)="toggled.emit(eq.id)"
          >
            @if (on) {
              <ab-icon name="check" />
            }
            {{ eq.name }}
          </button>
        }
        @if (!selected().length) {
          <span class="equip-chips-hint">{{ 'equipment.none' | translate }}</span>
        }
      </div>
    }
  `,
})
export class EquipmentChips {
  /** The exercise's equipment. */
  readonly options = input.required<Equipment[]>();
  /** The equipment ticked. */
  readonly selected = input.required<Equipment[]>();
  readonly disabled = input(false);
  readonly toggled = output<number>();

  protected readonly selectedIds = computed(() => new Set(this.selected().map((eq) => eq.id)));
}

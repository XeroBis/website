import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { Equipment } from '../workout/models';

/**
 * One toggle chip per equipment. By default the equipment used on an entry,
 * among its exercise's (none ticked = not specified); `label` and `hint` adapt
 * it to a filter. Shows nothing without equipment.
 */
@Component({
  selector: 'ab-equipment-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    @if (options().length) {
      <div class="equip-chips" role="group" [attr.aria-label]="label() | translate">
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
          <span class="equip-chips-hint">{{ hint() | translate }}</span>
        }
      </div>
    }
  `,
})
export class EquipmentChips {
  /** The equipment to choose from. */
  readonly options = input.required<Equipment[]>();
  /** The equipment ticked. */
  readonly selected = input.required<Equipment[]>();
  readonly disabled = input(false);
  /** Translation key of the group's accessible name. */
  readonly label = input('equipment.used');
  /** Translation key of the line shown while none is ticked. */
  readonly hint = input('equipment.none');
  readonly toggled = output<number>();

  protected readonly selectedIds = computed(() => new Set(this.selected().map((eq) => eq.id)));
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { equipmentLabel } from '../workout/format';

/** The equipment ticked on an entry, read-only (`Barbell + Bench`); nothing when none. */
@Component({
  selector: 'ab-equipment-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    @if (label()) {
      <span class="equip-line" [title]="'equipment.label' | translate"
        ><ab-icon name="dumbbell" />{{ label() }}</span
      >
    }
  `,
})
export class EquipmentLine {
  readonly equipments = input.required<{ name: string }[]>();
  protected readonly label = computed(() => equipmentLabel(this.equipments()));
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { equipmentLabel } from '../workout/format';
import { SettingValueInput } from '../workout/models';

/**
 * The equipment ticked on an entry with its settings' values, read-only
 * (`Machine (Seat 4) + Bench`); nothing when none.
 */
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
  readonly equipments = input.required<Parameters<typeof equipmentLabel>[0]>();
  readonly values = input<SettingValueInput[]>([]);
  protected readonly label = computed(() => equipmentLabel(this.equipments(), this.values()));
}

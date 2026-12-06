import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Equipment, EquipmentSetting, SettingValue, SettingValueInput } from '../workout/models';

/** A setting's new value (`null`: cleared). */
export interface SettingChange {
  settingId: number;
  value: SettingValue | null;
}

/**
 * The settings of the equipment ticked on an entry (seat height, grip…), one
 * field each, grouped by equipment. Emits on `change` (leaving the field or
 * Enter), not on every key. Shows nothing when no ticked equipment has any.
 */
@Component({
  selector: 'ab-setting-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    @for (eq of withSettings(); track eq.id) {
      <div class="setting-fields" role="group" [attr.aria-label]="eq.name">
        <span class="setting-fields-label">{{ eq.name }}</span>
        @for (setting of eq.settings; track setting.id) {
          <label class="setting-field"
            >{{ setting.name }}
            @if (setting.type === 'number') {
              <input
                type="number"
                inputmode="decimal"
                step="any"
                [value]="byId().get(setting.id) ?? ''"
                [disabled]="disabled()"
                (change)="emit(setting, $any($event.target).value)"
              />
            } @else {
              <input
                type="text"
                maxlength="100"
                [value]="byId().get(setting.id) ?? ''"
                [disabled]="disabled()"
                (change)="emit(setting, $any($event.target).value)"
              />
            }
          </label>
        }
      </div>
    }
  `,
})
export class SettingFields {
  /** The equipment ticked on the entry. */
  readonly equipments = input.required<Equipment[]>();
  readonly values = input.required<SettingValueInput[]>();
  readonly disabled = input(false);
  readonly changed = output<SettingChange>();

  protected readonly withSettings = computed(() =>
    this.equipments().filter((eq) => eq.settings.length),
  );
  protected readonly byId = computed(
    () => new Map(this.values().map((v) => [v.setting_id, v.value])),
  );

  protected emit(setting: EquipmentSetting, raw: string): void {
    const text = raw.trim();
    if (!text) {
      this.changed.emit({ settingId: setting.id, value: null });
      return;
    }
    const value = setting.type === 'number' ? Number(text) : text;
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    this.changed.emit({ settingId: setting.id, value });
  }
}

import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { EquipmentSettingInput, SettingType } from '../workout/models';

export const MAX_SETTINGS = 10;

/**
 * An equipment's settings being defined: each a name and a type (text or
 * number), in order. Settings with an `id` keep it, so their values stay.
 */
@Component({
  selector: 'ab-settings-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    <div class="settings-editor" role="group" [attr.aria-label]="'settings.title' | translate">
      @for (setting of settings(); track $index; let i = $index; let last = $last) {
        <div class="settings-row">
          <input
            type="text"
            maxlength="50"
            [attr.aria-label]="'settings.name' | translate"
            [placeholder]="'settings.name' | translate"
            [value]="setting.name"
            (input)="update(i, { name: $any($event.target).value })"
          />
          <select
            [attr.aria-label]="'settings.type' | translate"
            [value]="setting.type"
            (change)="update(i, { type: $any($event.target).value })"
          >
            @for (type of types; track type) {
              <option [value]="type" [selected]="type === setting.type">
                {{ 'settings.types.' + type | translate }}
              </option>
            }
          </select>
          <button
            type="button"
            class="icon-btn"
            [disabled]="i === 0"
            [attr.aria-label]="'settings.up' | translate"
            [title]="'settings.up' | translate"
            (click)="moveBy(i, -1)"
          >
            <ab-icon name="chevron-up" />
          </button>
          <button
            type="button"
            class="icon-btn"
            [disabled]="last"
            [attr.aria-label]="'settings.down' | translate"
            [title]="'settings.down' | translate"
            (click)="moveBy(i, 1)"
          >
            <ab-icon name="chevron-down" />
          </button>
          <button
            type="button"
            class="icon-btn danger"
            [attr.aria-label]="'settings.remove' | translate"
            [title]="'settings.remove' | translate"
            (click)="remove(i)"
          >
            <ab-icon name="trash" />
          </button>
        </div>
      } @empty {
        @if (hint()) {
          <p class="muted">{{ 'settings.empty' | translate }}</p>
        }
      }
      @if (settings().length < max) {
        <button type="button" class="btn ghost sm" (click)="add()">
          <ab-icon name="plus" /> {{ 'settings.add' | translate }}
        </button>
      }
    </div>
  `,
})
export class SettingsEditor {
  readonly settings = model.required<EquipmentSettingInput[]>();
  /** Explain what settings are when there is none. */
  readonly hint = input(true);
  protected readonly types: SettingType[] = ['number', 'text'];
  protected readonly max = MAX_SETTINGS;

  protected update(i: number, change: Partial<EquipmentSettingInput>): void {
    this.settings.set(this.settings().map((s, j) => (j === i ? { ...s, ...change } : s)));
  }

  protected add(): void {
    this.settings.set([...this.settings(), { name: '', type: 'number' }]);
  }

  protected remove(i: number): void {
    this.settings.set(this.settings().filter((_, j) => j !== i));
  }

  protected moveBy(i: number, by: -1 | 1): void {
    const list = [...this.settings()];
    [list[i], list[i + by]] = [list[i + by], list[i]];
    this.settings.set(list);
  }
}

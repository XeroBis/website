import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { Wall } from './geometry';
import { Opening } from './model';
import { MAX_OPENINGS, MIN_OPENING, putOnWall, wallLength, wallOf } from './openings';

type Field = 'w' | 'at' | 'sill' | 'h';

const round = (v: number) => Math.round(v * 100) / 100;
const side = (wall: Wall) =>
  wall.v ? (wall.n < 0 ? 'left' : 'right') : wall.n < 0 ? 'top' : 'bottom';

/** The room's doors and windows as a list, with the fields of the selected one. A
 * number out of bounds becomes the nearest one that fits (the wall, the ceiling). */
@Component({
  selector: 'ab-openings-editor',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows().length) {
      <ul class="piece-list">
        @for (row of rows(); track $index; let i = $index) {
          @let o = row.opening;
          <li>
            <div class="opening-row">
              <button
                type="button"
                class="piece"
                [class.on]="i === selected()"
                [attr.aria-expanded]="i === selected()"
                (click)="pick.emit(i)"
              >
                <span class="piece-name">
                  {{ 'rooms.opening.' + o.kind | translate }} · {{ o.w }} cm ·
                  {{ 'rooms.wall.' + (row.side ?? 'none') | translate }}
                </span>
                @if (!row.wall) {
                  <span class="flag warn" [title]="'rooms.opening.offWall' | translate">!</span>
                }
              </button>
              <button
                type="button"
                class="icon-btn"
                [attr.aria-label]="'rooms.opening.remove' | translate"
                [title]="'rooms.opening.remove' | translate"
                (click)="remove.emit(i)"
              >
                <ab-icon name="x" />
              </button>
            </div>
            @if (i === selected()) {
              <div class="opening-fields">
                @if (!row.wall) {
                  <p class="hint warn">{{ 'rooms.opening.offWall' | translate }}</p>
                }
                <label class="field">
                  <span>{{ 'rooms.opening.wall' | translate }}</span>
                  <select (change)="setWall(i, $any($event.target).value)">
                    @if (!row.wall) {
                      <option value="" selected>
                        {{ 'rooms.opening.chooseWall' | translate }}
                      </option>
                    }
                    @for (w of walls(); track $index) {
                      <option
                        [value]="$index"
                        [selected]="w === row.wall"
                        [disabled]="length(w) < o.w"
                      >
                        {{ 'rooms.wall.' + side(w) | translate }} ({{ length(w) }} cm)
                      </option>
                    }
                  </select>
                </label>
                <div class="duo">
                  @for (f of row.fields; track f.key) {
                    <label class="field">
                      <span>{{ 'rooms.opening.' + f.label | translate }}</span>
                      <input
                        type="number"
                        [min]="f.min"
                        [max]="f.max"
                        [value]="f.value"
                        (change)="setNumber(i, f.key, $any($event.target))"
                      />
                    </label>
                  }
                  @if (o.kind === 'door') {
                    <label class="field">
                      <span>{{ 'rooms.opening.opens' | translate }}</span>
                      <select (change)="setDoor(i, { opens: $any($event.target).value })">
                        @for (v of opens; track v) {
                          <option [value]="v" [selected]="v === o.opens">
                            {{ 'rooms.opening.opensTo.' + v | translate }}
                          </option>
                        }
                      </select>
                    </label>
                    <label class="field">
                      <span>{{ 'rooms.opening.hinge' | translate }}</span>
                      <select (change)="setDoor(i, { hinge: $any($event.target).value })">
                        @for (v of hinges; track v) {
                          <option [value]="v" [selected]="v === o.hinge">
                            {{ 'rooms.opening.hingeOn.' + v | translate }}
                          </option>
                        }
                      </select>
                    </label>
                  }
                </div>
              </div>
            }
          </li>
        }
      </ul>
    } @else {
      <p class="hint">{{ 'rooms.opening.none' | translate }}</p>
    }
    <div class="rooms-row">
      @for (kind of kinds; track kind) {
        <button type="button" class="btn-small" [disabled]="full()" (click)="add.emit(kind)">
          <ab-icon name="plus" /> {{ 'rooms.opening.add.' + kind | translate }}
        </button>
      }
    </div>
  `,
})
export class OpeningsEditor {
  readonly openings = input.required<Opening[]>();
  readonly walls = input.required<Wall[]>();
  readonly ceiling = input.required<number>();
  readonly selected = input<number | null>(null);

  readonly pick = output<number>();
  readonly add = output<Opening['kind']>();
  readonly edit = output<{ index: number; opening: Opening }>();
  readonly remove = output<number>();

  protected readonly kinds = ['door', 'window'] as const;
  protected readonly opens = ['in', 'out'] as const;
  protected readonly hinges = ['left', 'right'] as const;
  protected readonly side = side;
  protected readonly length = (wall: Wall) => round(wallLength(wall));
  protected readonly full = computed(() => this.openings().length >= MAX_OPENINGS);
  protected readonly rows = computed(() =>
    this.openings().map((opening) => {
      const wall = wallOf(this.walls(), opening);
      return { opening, wall, side: wall && side(wall), fields: this.fields(opening, wall) };
    }),
  );

  private fields(o: Opening, wall: Wall | undefined) {
    const long = wall ? wallLength(wall) : 10_000;
    const list: { key: Field; label: string; value: number; min: number; max: number }[] = [
      { key: 'w', label: 'w', value: o.w, min: MIN_OPENING, max: long },
    ];
    // Off the walls, there is nothing to measure a position from.
    if (wall) {
      const label = wall.v ? 'fromTop' : 'fromLeft';
      list.push({ key: 'at', label, value: o.at - wall.a, min: 0, max: long - o.w });
    }
    if (o.kind === 'window') {
      list.push(
        { key: 'sill', label: 'sill', value: o.sill, min: 0, max: this.ceiling() - o.h },
        { key: 'h', label: 'h', value: o.h, min: MIN_OPENING, max: this.ceiling() - o.sill },
      );
    }
    return list.map((f) => ({ ...f, value: round(f.value), max: round(f.max) }));
  }

  protected setNumber(index: number, key: Field, field: HTMLInputElement): void {
    const { opening, wall, fields } = this.rows()[index];
    const f = fields.find((x) => x.key === key)!;
    const typed = field.valueAsNumber;
    const v = Number.isFinite(typed) ? Math.max(f.min, Math.min(typed, f.max)) : f.value;
    // The binding doesn't refresh when the value ends up as it was.
    field.value = String(v);
    if (v === f.value) return;
    const offset = wall ? opening.at - wall.a : 0;
    let next: Opening;
    if (key === 'at') next = putOnWall(opening, wall!, v);
    else if (key === 'w') {
      next = { ...opening, w: v };
      if (wall) next = putOnWall(next, wall, offset);
    } else next = { ...opening, [key]: v } as Opening;
    this.edit.emit({ index, opening: next });
  }

  protected setWall(index: number, value: string): void {
    const wall = this.walls()[Number(value)];
    if (value === '' || !wall) return;
    const { opening } = this.rows()[index];
    const middle = Math.round((wallLength(wall) - opening.w) / 2);
    this.edit.emit({ index, opening: putOnWall(opening, wall, middle) });
  }

  protected setDoor(index: number, change: { opens?: 'in' | 'out'; hinge?: 'left' | 'right' }) {
    this.edit.emit({ index, opening: { ...this.openings()[index], ...change } as Opening });
  }
}

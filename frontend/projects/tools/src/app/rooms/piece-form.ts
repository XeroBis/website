import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  model,
  output,
  untracked,
  viewChildren,
} from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { fromCorner, pieceSize } from './geometry';
import { Box, Furniture } from './model';
import { FurnitureInput } from './rooms-api';

export const MAX_BOXES = 50;
const MAX_NAME = 100;
const SIZE_RULES = [Validators.required, Validators.min(1), Validators.max(10_000)];
const OFFSET_RULES = [Validators.required, Validators.min(0), Validators.max(10_000)];
/** A box added to a piece, on the floor against its right side. */
const NEW_BOX = { y: 0, z: 0, w: 40, d: 40, h: 40 };

/** The server trims names, so spaces around one don't count. */
function pieceName(control: AbstractControl<string>): ValidationErrors | null {
  const length = control.value.trim().length;
  if (!length) return { empty: true };
  return length > MAX_NAME ? { tooLong: true } : null;
}

/** A catalogue piece's name and boxes. Gives the whole piece on every change that
 * is valid; an invalid field shows why, and nothing is given until it is fixed. */
@Component({
  selector: 'ab-piece-form',
  imports: [Icon, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let f = form();
    @let name = f.controls.name;
    @let boxes = f.controls.boxes;
    <form [formGroup]="f" (input)="changed()" (submit)="$event.preventDefault()">
      <label class="field">
        <span>{{ 'rooms.name' | translate }}</span>
        <input
          type="text"
          formControlName="name"
          autocomplete="off"
          aria-describedby="piece-name-note"
          [attr.aria-invalid]="name.invalid"
        />
      </label>
      <p id="piece-name-note" class="add-note bad">
        @if (name.hasError('empty')) {
          {{ 'rooms.addNote.noName' | translate }}
        } @else if (name.hasError('tooLong')) {
          {{ 'rooms.addNote.longName' | translate }}
        }
      </p>
      <ol class="box-list" formArrayName="boxes">
        @for (box of boxes.controls; track box; let i = $index) {
          <li
            #card
            class="box-card"
            [class.on]="selected() === i"
            [formGroupName]="i"
            (focusin)="selected.set(i)"
          >
            <div class="box-head">
              <h3>{{ 'furniture.box' | translate: { n: i + 1 } }}</h3>
              <input
                type="color"
                class="color-input"
                formControlName="color"
                [attr.aria-label]="'furniture.boxColor' | translate: { n: i + 1 }"
              />
              <button
                type="button"
                class="icon-btn"
                [disabled]="boxes.length >= maxBoxes"
                [attr.aria-label]="'furniture.duplicateBox' | translate: { n: i + 1 }"
                [title]="'furniture.duplicateBox' | translate: { n: i + 1 }"
                (click)="duplicate(i)"
              >
                <ab-icon name="copy" />
              </button>
              <button
                type="button"
                class="icon-btn danger"
                [disabled]="boxes.length < 2"
                [attr.aria-label]="'furniture.removeBox' | translate: { n: i + 1 }"
                [title]="
                  (boxes.length < 2 ? 'furniture.lastBox' : 'furniture.removeBox')
                    | translate: { n: i + 1 }
                "
                (click)="remove(i)"
              >
                <ab-icon name="trash" />
              </button>
            </div>
            <div class="trio">
              @for (field of fields; track field.key) {
                <label class="field">
                  <span>{{ field.label | translate }}</span>
                  <input
                    type="number"
                    step="any"
                    [min]="field.min"
                    max="10000"
                    [formControlName]="field.key"
                    [attr.aria-describedby]="'box-note-' + i"
                    [attr.aria-invalid]="box.controls[field.key].invalid"
                  />
                </label>
              }
            </div>
            <p [id]="'box-note-' + i" class="add-note bad">
              @if (box.controls.w.invalid || box.controls.d.invalid || box.controls.h.invalid) {
                {{ 'rooms.addNote.size' | translate }}
              } @else if (box.invalid) {
                {{ 'furniture.offsetNote' | translate }}
              }
            </p>
          </li>
        }
      </ol>
      <div class="rooms-row">
        <button
          type="button"
          class="btn-small"
          [disabled]="boxes.length >= maxBoxes"
          (click)="add()"
        >
          <ab-icon name="plus" /> {{ 'furniture.addBox' | translate }}
        </button>
        @if (boxes.length >= maxBoxes) {
          <span class="hint-inline">{{ 'furniture.maxBoxes' | translate: { n: maxBoxes } }}</span>
        }
      </div>
    </form>
  `,
})
export class PieceForm {
  readonly piece = input.required<Furniture>();
  /** The box being edited, by index. */
  readonly selected = model<number | null>(null);
  readonly edited = output<FurnitureInput>();

  protected readonly maxBoxes = MAX_BOXES;
  protected readonly fields = [
    { key: 'w', label: 'rooms.width', min: 1 },
    { key: 'd', label: 'rooms.depth', min: 1 },
    { key: 'h', label: 'rooms.pieceHeight', min: 1 },
    { key: 'x', label: 'furniture.x', min: 0 },
    { key: 'y', label: 'furniture.y', min: 0 },
    { key: 'z', label: 'rooms.place.z', min: 0 },
  ] as const;

  private readonly fb = inject(NonNullableFormBuilder);
  private readonly cards = viewChildren<ElementRef<HTMLElement>>('card');
  private readonly pieceId = computed(() => this.piece().id);
  /** Built once per piece: its own changes, coming back through `piece`, don't
   * rebuild it under the user's cursor. */
  protected readonly form = computed(() => {
    this.pieceId();
    const { name, boxes } = untracked(this.piece);
    return this.fb.group({
      name: [name, pieceName],
      boxes: this.fb.array(boxes.map((b) => this.boxGroup(b))),
    });
  });

  /** Brings a box's fields into view (it was clicked in the 3D preview). */
  show(index: number): void {
    this.selected.set(index);
    this.cards()[index]?.nativeElement.scrollIntoView?.({ block: 'nearest' });
  }

  private boxGroup(b: Box) {
    return this.fb.group({
      x: [b.x, OFFSET_RULES],
      y: [b.y, OFFSET_RULES],
      z: [b.z, OFFSET_RULES],
      w: [b.w, SIZE_RULES],
      d: [b.d, SIZE_RULES],
      h: [b.h, SIZE_RULES],
      color: [b.color],
    });
  }

  protected changed(): void {
    if (this.form().invalid) return;
    const { name, boxes } = this.form().getRawValue();
    this.edited.emit({ name: name.trim(), boxes: fromCorner(boxes) });
  }

  protected add(): void {
    const boxes = this.form().controls.boxes.getRawValue();
    const color = boxes[boxes.length - 1].color;
    this.insert(boxes.length, { ...NEW_BOX, x: pieceSize(boxes).w, color });
  }

  /** A copy against the box's right side, so it isn't hidden inside it. */
  protected duplicate(index: number): void {
    const box = this.form().controls.boxes.at(index).getRawValue();
    this.insert(index + 1, { ...box, x: box.x + box.w });
  }

  private insert(index: number, box: Box): void {
    this.form().controls.boxes.insert(index, this.boxGroup(box));
    this.selected.set(index);
    this.changed();
  }

  protected remove(index: number): void {
    this.form().controls.boxes.removeAt(index);
    this.selected.set(null);
    this.changed();
  }
}

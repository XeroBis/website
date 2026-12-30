import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { NEW_PIECE_SIZE, PieceSize } from './defaults';

export interface NewPiece {
  name: string;
  size: PieceSize;
}

const MAX_NAME = 100;
export const SIZE_RULES = [Validators.required, Validators.min(1), Validators.max(10_000)];

/** The server trims names, so spaces around one don't count. */
export function pieceName(control: AbstractControl<string>): ValidationErrors | null {
  const length = control.value.trim().length;
  if (!length) return { empty: true };
  return length > MAX_NAME ? { tooLong: true } : null;
}

/** "Add furniture": a piece's name and size. Starts over after each piece. */
@Component({
  selector: 'ab-add-piece',
  imports: [Icon, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let name = form.controls.name;
    @let size = form.controls.size;
    <form [formGroup]="form" (ngSubmit)="submit()">
      <label class="field">
        <span>{{ 'rooms.name' | translate }}</span>
        <input
          type="text"
          formControlName="name"
          autocomplete="off"
          aria-describedby="add-piece-name-note"
          [attr.aria-invalid]="name.invalid && (name.dirty || name.touched)"
        />
      </label>
      <p
        id="add-piece-name-note"
        class="add-note"
        [class.bad]="name.invalid && (name.dirty || name.touched)"
      >
        @if (name.hasError('empty')) {
          {{ 'rooms.addNote.noName' | translate }}
        } @else if (name.hasError('tooLong')) {
          {{ 'rooms.addNote.longName' | translate }}
        }
      </p>
      <div class="trio" formGroupName="size">
        @for (f of sizeFields; track f.key) {
          <label class="field">
            <span>{{ 'rooms.' + f.label | translate }}</span>
            <input
              type="number"
              min="1"
              max="10000"
              step="any"
              [formControlName]="f.key"
              aria-describedby="add-piece-size-note"
              [attr.aria-invalid]="size.controls[f.key].invalid"
            />
          </label>
        }
      </div>
      <p id="add-piece-size-note" class="add-note bad">
        @if (size.invalid) {
          {{ 'rooms.addNote.size' | translate }}
        }
      </p>
      <button type="submit" class="btn-primary" [disabled]="form.invalid">
        <ab-icon name="plus" /> {{ 'rooms.add' | translate }}
      </button>
    </form>
  `,
})
export class AddPiece {
  readonly add = output<NewPiece>();

  protected readonly sizeFields = [
    { key: 'w', label: 'width' },
    { key: 'd', label: 'depth' },
    { key: 'h', label: 'pieceHeight' },
  ] as const;

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    name: ['', pieceName],
    size: this.fb.group({
      w: [NEW_PIECE_SIZE.w, SIZE_RULES],
      d: [NEW_PIECE_SIZE.d, SIZE_RULES],
      h: [NEW_PIECE_SIZE.h, SIZE_RULES],
    }),
  });

  protected submit(): void {
    if (this.form.invalid) return;
    const { name, size } = this.form.getRawValue();
    this.add.emit({ name: name.trim(), size });
    this.form.reset();
  }
}

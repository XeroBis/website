import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { pieceSize } from './geometry';
import { Furniture } from './model';

/** Picks a piece of the user's furniture catalogue to place in the room. */
@Component({
  selector: 'ab-catalogue-picker',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (options().length) {
      <div class="catalogue-row">
        <select
          [attr.aria-label]="'rooms.cataloguePiece' | translate"
          (change)="pickedId.set(+$any($event.target).value)"
        >
          @for (o of options(); track o.piece.id) {
            <option [value]="o.piece.id" [selected]="o.piece.id === pickedId()">
              {{ o.piece.name }} ({{ 'rooms.sizeOf' | translate: o.size }})
            </option>
          }
        </select>
        <button type="button" class="btn-primary" (click)="submit()">
          <ab-icon name="plus" /> {{ 'rooms.placePiece' | translate }}
        </button>
      </div>
    } @else {
      <p class="hint">{{ 'rooms.catalogueEmpty' | translate }}</p>
    }
  `,
})
export class CataloguePicker {
  readonly pieces = input.required<Furniture[]>();
  readonly place = output<Furniture>();

  protected readonly options = computed(() =>
    this.pieces().map((piece) => ({ piece, size: pieceSize(piece.boxes) })),
  );
  protected readonly pickedId = linkedSignal(() => this.pieces()[0]?.id);

  protected submit(): void {
    const piece = this.pieces().find((p) => p.id === this.pickedId());
    if (piece) this.place.emit(piece);
  }
}

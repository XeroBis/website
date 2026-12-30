import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  input,
  output,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

/** Asks before a deletion, in a native modal `<dialog>` (focus trap, Escape). Open
 * for as long as it is rendered. `heading`, `message` and `confirm` are already
 * translated. */
@Component({
  selector: 'ab-confirm-dialog',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      class="confirm"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      (cancel)="$event.preventDefault(); closed.emit(false)"
      (click)="$event.target === dialog && closed.emit(false)"
    >
      <div class="confirm-body">
        <h2 id="confirm-title">{{ heading() }}</h2>
        <p id="confirm-message">{{ message() }}</p>
        <div class="confirm-actions">
          <button type="button" class="btn-secondary" autofocus (click)="closed.emit(false)">
            {{ 'rooms.cancel' | translate }}
          </button>
          <button type="button" class="btn-primary danger" (click)="closed.emit(true)">
            {{ confirm() }}
          </button>
        </div>
      </div>
    </dialog>
  `,
})
export class ConfirmDialog {
  readonly heading = input.required<string>();
  readonly message = input.required<string>();
  readonly confirm = input.required<string>();
  /** True when confirmed; false on Cancel, Escape or a click outside. */
  readonly closed = output<boolean>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      const el = this.dialog().nativeElement;
      // jsdom has no showModal.
      if (el.showModal) el.showModal();
      else el.setAttribute('open', '');
    });
  }
}

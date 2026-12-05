import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { VARIANT_LABELS, VariantType } from '../../../models/card.model';
import { variantIconUrl } from '../../../util/variant-icons.util';

/** One print's icon and a count, as a chip: "[icon] 2" or "[icon] ×2". */
@Component({
  selector: 'ab-print-count',
  template: `<span class="print-count" [title]="title()">
    <img [src]="iconUrl()" [alt]="label()" />{{ prefix() }}{{ quantity() }}
  </span>`,
  styleUrl: './print-count.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrintCountComponent {
  readonly variantType = input.required<VariantType>();
  readonly quantity = input.required<number>();
  /** Writes the count as "×2" (copies in a deck) rather than "2". */
  readonly times = input(false);

  readonly label = computed(() => VARIANT_LABELS[this.variantType()]);
  readonly iconUrl = computed(() => variantIconUrl(this.variantType()));
  readonly prefix = computed(() => (this.times() ? '×' : ''));
  readonly title = computed(() => `${this.label()}: ${this.prefix()}${this.quantity()}`);
}

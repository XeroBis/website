import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CatalogService } from '../../../services/catalog.service';
import { rarityCategory } from '../../../util/rarity-category.util';
import { rarityIconUrl } from '../../../util/rarity-icons.util';
import { setSymbolPath } from '../../../util/set-symbol.util';

/** A card's set symbol, number and rarity icon, names on hover. An icon
 * that fails to load is replaced by its name. */
@Component({
  selector: 'ab-card-set-badge',
  templateUrl: './card-set-badge.component.html',
  styleUrl: './card-set-badge.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CardSetBadgeComponent {
  private readonly catalogService = inject(CatalogService);

  readonly imagePath = input.required<string>();
  readonly setName = input.required<string>();
  readonly cardNumber = input<string | null>(null);
  readonly rarity = input<string | null>(null);

  readonly symbolUrl = computed(() => {
    const path = setSymbolPath(this.imagePath());
    return path ? this.catalogService.imageUrl(path) : null;
  });
  readonly rarityUrl = computed(() => {
    const rarity = this.rarity();
    return rarity ? rarityIconUrl(rarityCategory(rarity)) : null;
  });

  /** URLs that failed, so a new card's icons get their own try. */
  private readonly failed = signal<ReadonlySet<string>>(new Set());

  showsIcon(url: string | null): boolean {
    return url !== null && !this.failed().has(url);
  }

  onError(url: string | null): void {
    if (url) {
      this.failed.update((failed) => new Set(failed).add(url));
    }
  }
}

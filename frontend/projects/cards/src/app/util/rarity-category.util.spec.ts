import { rarityCategory, sortRarityCategories } from './rarity-category.util';

describe('rarity categories', () => {
  it('keeps the Mega Evolution rarities as their own categories', () => {
    expect(rarityCategory('Futuristic Rare')).toBe('Futuristic Rare');
    expect(rarityCategory('Classic Collection')).toBe('Classic Collection');
    expect(rarityCategory('RGB Rare')).toBe('RGB Rare');
  });

  it('orders the new Mega Evolution rarity categories before promos', () => {
    expect(
      sortRarityCategories([
        'RGB Rare',
        'Promo',
        'Classic Collection',
        'Futuristic Rare',
        'Pikachu rare',
      ]),
    ).toEqual(['Pikachu rare', 'Futuristic Rare', 'Classic Collection', 'RGB Rare', 'Promo']);
  });
});

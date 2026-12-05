import { setSymbolPath } from './set-symbol.util';

describe('setSymbolPath', () => {
  it('points to the symbol beside the set folder of a scan', () => {
    expect(setSymbolPath('Mega Evolution/CRI/cards/76_azs_tranquility_standard_EN.jpg')).toBe(
      'Mega Evolution/CRI/CRI_symbol.png',
    );
  });

  it('is null for a path without a cards folder', () => {
    expect(setSymbolPath('CRI/76.jpg')).toBeNull();
    expect(setSymbolPath('')).toBeNull();
    expect(setSymbolPath(null)).toBeNull();
  });
});

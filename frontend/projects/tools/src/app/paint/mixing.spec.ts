import { Color } from 'spectral.js';

import { closeness, findMixes, mixColor } from './mixing';

const BLUE = { name: 'Blue', color: '#1b3a8c' };
const RED = { name: 'Red', color: '#c62828' };
const YELLOW = { name: 'Yellow', color: '#f5c400' };
const WHITE = { name: 'White', color: '#ffffff' };
const BLACK = { name: 'Black', color: '#1a1a1a' };
const PAINTS = [BLUE, RED, YELLOW, WHITE, BLACK];

const hue = (hex: string) => {
  const [, a, b] = new Color(hex).OKLab;
  return (Math.atan2(b, a) * 180) / Math.PI;
};

describe('mixing', () => {
  it('mixes like pigment: blue and yellow give green, not grey', () => {
    const green = mixColor([BLUE, YELLOW], [1, 1]);
    expect(green).toMatch(/^#[0-9a-f]{6}$/);
    // OKLab green is around 140°; grey has no hue to speak of.
    expect(hue(green)).toBeGreaterThan(100);
    expect(hue(green)).toBeLessThan(180);
    const [, a, b] = new Color(green).OKLab;
    expect(Math.hypot(a, b)).toBeGreaterThan(0.05);
  });

  it('weighs paints by their drops', () => {
    const light = new Color(mixColor([WHITE, BLACK], [4, 1])).OKLab[0];
    const dark = new Color(mixColor([WHITE, BLACK], [1, 4])).OKLab[0];
    expect(light).toBeGreaterThan(dark);
  });

  it('finds a paint on its own as an exact match, in its simplest form', () => {
    const [best] = findMixes(YELLOW.color, PAINTS);
    expect(best.drops).toEqual([{ paint: YELLOW, drops: 1 }]);
    expect(best.distance).toBeLessThan(0.5);
    expect(closeness(best.distance)).toBe('veryClose');
  });

  it('finds the drops of a mix it can make, most drops first', () => {
    const target = mixColor([BLUE, YELLOW, WHITE], [1, 3, 2]);
    const mixes = findMixes(target, PAINTS);
    expect(mixes).toHaveLength(5);
    expect(mixes[0].drops).toEqual([
      { paint: YELLOW, drops: 3 },
      { paint: WHITE, drops: 2 },
      { paint: BLUE, drops: 1 },
    ]);
    expect(mixes[0].color).toBe(target);
    // Sorted closest first, and no mix is a multiple of another.
    const distances = mixes.map((m) => m.distance);
    expect([...distances].sort((x, y) => x - y)).toEqual(distances);
    const keys = mixes.map((m) => m.drops.map((d) => `${d.paint.name}${d.drops}`).join());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('says when the paints cannot reach a colour', () => {
    const [best] = findMixes('#00ffff', [RED, YELLOW, WHITE]);
    expect(closeness(best.distance)).toBe('far');
  });

  it('searches six paints quickly and refuses more', () => {
    const six = [...PAINTS, { name: 'Green', color: '#2e8b57' }];
    const start = performance.now();
    expect(findMixes('#6b8e23', six)).toHaveLength(5);
    expect(performance.now() - start).toBeLessThan(5000);
    expect(() => findMixes('#6b8e23', [...six, { name: 'Brown', color: '#8b4513' }])).toThrow();
  });

  it('grades closeness', () => {
    expect([1.9, 2, 4.9, 5, 9.9, 10].map(closeness)).toEqual([
      'veryClose',
      'close',
      'close',
      'approximate',
      'approximate',
      'far',
    ]);
  });
});

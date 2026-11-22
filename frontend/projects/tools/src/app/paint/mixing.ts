import { Color, mix } from 'spectral.js';

/** Drops of one paint in a mix: 0 to this. */
export const MAX_DROPS = 5;
/** Paints the search may combine: 6 → 46,655 mixes, 7 would be 280,000. */
export const MAX_SEARCH_PAINTS = 6;

export interface MixPaint {
  name: string;
  /** `#rrggbb`. */
  color: string;
}

export interface Mix {
  /** Most drops first. */
  drops: { paint: MixPaint; drops: number }[];
  /** The simulated result, `#rrggbb`. */
  color: string;
  /** OKLab distance to the target, ×100 (< 2 is hard to tell apart). */
  distance: number;
}

export type Closeness = 'veryClose' | 'close' | 'approximate' | 'far';

export function closeness(distance: number): Closeness {
  if (distance < 2) return 'veryClose';
  if (distance < 5) return 'close';
  if (distance < 10) return 'approximate';
  return 'far';
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

function oklabDistance(a: number[], b: number[]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
}

/** The simulated colour of `drops[i]` drops of `paints[i]` (at least one drop in all). */
export function mixColor(paints: MixPaint[], drops: number[]): string {
  return simulate(
    paints.map((p) => new Color(p.color)),
    drops,
  )
    .toString()
    .toLowerCase();
}

function simulate(colors: Color[], drops: number[]): Color {
  // spectral.js squares each factor: √drops makes a paint's weight proportional to its drops.
  const parts = colors.flatMap((c, i) =>
    drops[i] ? [[c, Math.sqrt(drops[i])] as [Color, number]] : [],
  );
  return mix(...parts);
}

/**
 * The `count` mixes closest to `target`, trying every combination of 0–MAX_DROPS
 * drops of each paint. A mix that is a multiple of a smaller one (2 + 2 = 1 + 1)
 * is skipped: it gives the same colour with more paint.
 */
export function findMixes(target: string, paints: MixPaint[], count = 5): Mix[] {
  if (paints.length > MAX_SEARCH_PAINTS) throw new Error('too many paints');
  const colors = paints.map((p) => new Color(p.color));
  const goal = new Color(target).OKLab;
  const base = MAX_DROPS + 1;
  const best: { drops: number[]; color: Color; distance: number }[] = [];
  const drops = new Array<number>(paints.length).fill(0);

  for (let k = 1; k < base ** paints.length; k++) {
    let rest = k;
    let divisor = 0;
    for (let i = 0; i < paints.length; i++) {
      drops[i] = rest % base;
      rest = Math.floor(rest / base);
      divisor = gcd(divisor, drops[i]);
    }
    if (divisor > 1) continue;
    const color = simulate(colors, drops);
    const distance = oklabDistance(color.OKLab, goal);
    if (best.length === count && distance >= best[count - 1].distance) continue;
    const at = best.findIndex((b) => distance < b.distance);
    best.splice(at < 0 ? best.length : at, 0, { drops: [...drops], color, distance });
    if (best.length > count) best.pop();
  }

  return best.map((b) => ({
    drops: b.drops
      .map((d, i) => ({ paint: paints[i], drops: d }))
      .filter((d) => d.drops > 0)
      .sort((x, y) => y.drops - x.drops),
    color: b.color.toString().toLowerCase(),
    distance: Math.round(b.distance * 10) / 10,
  }));
}

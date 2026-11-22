// Types for the parts of spectral.js (a UMD script without its own) the paint mixer uses.
declare module 'spectral.js' {
  export class Color {
    constructor(value: string | number[]);
    readonly sRGB: number[];
    readonly OKLab: number[];
    tintingStrength: number;
    toString(options?: { format?: 'hex' | 'rgb'; method?: 'map' | 'clip' }): string;
  }
  /** Kubelka-Munk mix; each factor is squared, then weighted by the colour's luminance. */
  export function mix(...colors: [Color, number][]): Color;
}

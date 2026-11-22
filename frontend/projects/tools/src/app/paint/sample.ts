/** `#rrggbb` of three 0–255 channels. */
export function toHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

export const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The average colour of the square of side `2 × radius + 1` centred on (x, y),
 * clipped to the image. Transparent pixels are left out.
 */
export function averageColor(
  image: { data: ArrayLike<number>; width: number; height: number },
  x: number,
  y: number,
  radius: number,
): string | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (let py = Math.max(0, cy - radius); py <= Math.min(image.height - 1, cy + radius); py++) {
    for (let px = Math.max(0, cx - radius); px <= Math.min(image.width - 1, cx + radius); px++) {
      const i = (py * image.width + px) * 4;
      if (image.data[i + 3] === 0) continue;
      r += image.data[i];
      g += image.data[i + 1];
      b += image.data[i + 2];
      n++;
    }
  }
  return n ? toHex(r / n, g / n, b / n) : null;
}

/** The sample's radius for an image `width` pixels wide: about 1 % of it, at least 1 pixel. */
export const sampleRadius = (width: number): number => Math.max(1, Math.round(width / 200));

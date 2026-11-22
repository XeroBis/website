import { averageColor, sampleRadius, toHex } from './sample';

/** A width×height RGBA image, every pixel from `pixel(x, y)`. */
function image(width: number, height: number, pixel: (x: number, y: number) => number[]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  return { data, width, height };
}

describe('sample', () => {
  it('formats hex', () => {
    expect(toHex(255, 0, 15.6)).toBe('#ff0010');
  });

  it('averages the square around the point, clipped to the image', () => {
    // Left half red, right half blue.
    const img = image(4, 4, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    expect(averageColor(img, 0, 0, 1)).toBe('#ff0000');
    expect(averageColor(img, 3, 3, 1)).toBe('#0000ff');
    // x = 1.6 rounds to 2: columns 1–3, one red for two blue.
    expect(averageColor(img, 1.6, 1, 1)).toBe('#5500aa');
  });

  it('leaves transparent pixels out', () => {
    const img = image(3, 1, (x) => (x === 1 ? [0, 255, 0, 255] : [255, 255, 255, 0]));
    expect(averageColor(img, 1, 0, 1)).toBe('#00ff00');
    expect(
      averageColor(
        image(1, 1, () => [0, 0, 0, 0]),
        0,
        0,
        1,
      ),
    ).toBeNull();
  });

  it('samples about 1 % of the width', () => {
    expect([10, 400, 4000].map(sampleRadius)).toEqual([1, 2, 20]);
  });
});

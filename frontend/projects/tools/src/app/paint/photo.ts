import { Injectable } from '@angular/core';

import { averageColor, sampleRadius } from './sample';

/** Reads a photo's pixels on a canvas. Tests provide a fake (jsdom has no canvas). */
@Injectable({ providedIn: 'root' })
export class PhotoSampler {
  private pixels: { image: HTMLImageElement; data: ImageData } | null = null;

  /** The average colour around (x, y), in the image's own pixels. */
  sample(image: HTMLImageElement, x: number, y: number): string | null {
    if (this.pixels?.image !== image) {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return null;
      context.drawImage(image, 0, 0);
      this.pixels = { image, data: context.getImageData(0, 0, canvas.width, canvas.height) };
    }
    return averageColor(this.pixels.data, x, y, sampleRadius(image.naturalWidth));
  }
}

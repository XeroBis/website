import { DestroyRef, Injectable, inject, signal } from '@angular/core';

import { ImageType, imageType, readBytes } from '../pdf/files';
import { Raster } from '../pdf/raster';
import { Skipped, newId } from '../pdf/sources';

/** An image ready to place: uploaded, or drawn on the pad. */
export interface StampImage {
  id: string;
  name: string;
  /** The file as picked or drawn. */
  original: Blob;
  originalType: ImageType;
  drawn: boolean;
  /** Pixel size (after cleaning, which may shrink it): only the ratio matters. */
  width: number;
  height: number;
  /** "Remove white background", and how much counts as white (0–100). */
  clearWhite: boolean;
  strength: number;
  /** What gets embedded and shown: the original, or the cleaned PNG. */
  bytes: Uint8Array;
  type: ImageType;
  url: string;
}

const DEFAULT_STRENGTH = 50;

/** The PDF editor's images to place (signatures, stamps, logos). Provided by its page. */
@Injectable()
export class StampImages {
  private readonly raster = inject(Raster);
  private readonly items = signal<StampImage[]>([]);
  readonly all = this.items.asReadonly();
  /** By image id, the latest cleaning asked for. */
  private readonly processing = new Map<string, number>();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.items().forEach((i) => URL.revokeObjectURL(i.url)));
  }

  /** Adds the JPGs and PNGs among `files`; returns the others, and the unreadable ones. */
  async add(files: readonly File[]): Promise<Skipped[]> {
    const skipped: Skipped[] = [];
    const added: StampImage[] = [];
    for (const file of files) {
      const type = imageType(file);
      if (!type) {
        skipped.push({ name: file.name, reason: 'notImage' });
        continue;
      }
      const image = await this.prepare(file, type, file.name, false);
      if (image) added.push(image);
      else skipped.push({ name: file.name, reason: 'invalid' });
    }
    this.items.update((all) => [...all, ...added]);
    return skipped;
  }

  async addDrawing(blob: Blob): Promise<StampImage | null> {
    const n = this.items().filter((i) => i.drawn).length + 1;
    const image = await this.prepare(blob, 'png', `signature-${n}.png`, true);
    if (image) this.items.update((all) => [...all, image]);
    return image;
  }

  remove(image: StampImage): void {
    URL.revokeObjectURL(image.url);
    this.items.update((all) => all.filter((i) => i.id !== image.id));
  }

  /** Reads an image (null if the browser can't decode it), cleaned if it's a JPG. */
  private async prepare(
    original: Blob,
    type: ImageType,
    name: string,
    drawn: boolean,
  ): Promise<StampImage | null> {
    const size = await this.raster.size(original);
    if (!size) return null;
    return this.process({
      id: newId(),
      name,
      original,
      originalType: type,
      drawn,
      ...size,
      clearWhite: !drawn && type === 'jpg',
      strength: DEFAULT_STRENGTH,
      bytes: new Uint8Array(),
      type,
      url: '',
    });
  }

  /** Builds what gets embedded: the original, or a PNG without its white background. */
  private async process(image: StampImage): Promise<StampImage | null> {
    try {
      const blob = image.clearWhite
        ? await this.raster.clearWhite(image.original, image.strength)
        : image.original;
      const size = image.clearWhite ? await this.raster.size(blob) : null;
      return {
        ...image,
        ...(size ?? {}),
        bytes: await readBytes(blob),
        type: image.clearWhite ? 'png' : image.originalType,
        url: URL.createObjectURL(blob),
      };
    } catch {
      return null;
    }
  }

  /** Changes how the white background is removed, and cleans the image again. */
  async clean(
    image: StampImage,
    change: Partial<Pick<StampImage, 'clearWhite' | 'strength'>>,
  ): Promise<void> {
    // The settings show at once; only the last of several quick changes lands.
    const ticket = (this.processing.get(image.id) ?? 0) + 1;
    this.processing.set(image.id, ticket);
    this.items.update((all) => all.map((i) => (i.id === image.id ? { ...i, ...change } : i)));
    const latest = this.items().find((i) => i.id === image.id);
    const next = latest && (await this.process(latest));
    if (!next) return;
    if (this.processing.get(image.id) !== ticket || !this.items().some((i) => i.id === image.id)) {
      URL.revokeObjectURL(next.url);
      return;
    }
    this.items.update((all) =>
      all.map((i) => {
        if (i.id !== image.id) return i;
        URL.revokeObjectURL(i.url);
        return next;
      }),
    );
  }
}

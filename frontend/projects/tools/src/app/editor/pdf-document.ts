import { moveItemInArray } from '@angular/cdk/drag-drop';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import { ImageInput, PageBox, PagePick, ShownRect, pageBoxes, turnRect } from '../pdf/ops';
import { PdfRenderer } from '../pdf/renderer';
import { PdfSource, Skipped, newId, readPdfs } from '../pdf/sources';
import { StampImage, StampImages } from './stamp-images';

/** File tags, in order of adding (then round again). */
const COLORS = ['#2b56e0', '#d9731a', '#138a7e', '#7c4dce', '#c2305a', '#8a7400'];

export interface EditorFile extends PdfSource {
  color: string;
  /** Each page's size as the file shows it. */
  boxes: PageBox[];
}

export interface EditorPage {
  key: string;
  /** The file it comes from, and its page there (0-based). */
  file: EditorFile;
  index: number;
  /** Degrees clockwise added, any multiple of 90 (kept unbounded so the turn animates the short way). */
  rotate: number;
  deleted: boolean;
}

/** An image on a page: its box as fractions of the page as shown (height from the image's ratio). */
export interface PlacedStamp {
  id: string;
  image: string;
  /** The page's key. */
  page: string;
  x: number;
  y: number;
  width: number;
  /** Degrees clockwise the image is turned as shown: it turned with its page. */
  turn: number;
}

/** A new stamp's width, as a fraction of the page. */
const START_WIDTH = 0.3;
const MIN_WIDTH = 0.02;

const sideways = (turn: number) => turn % 180 !== 0;

export const isTurned = (page: EditorPage) => page.rotate % 360 !== 0;

/**
 * What the PDF editor works on: the files, their pages in the output's order,
 * and the images placed on them. Provided by its page, shared by its two views.
 */
@Injectable()
export class PdfDocument {
  private readonly renderer = inject(PdfRenderer);
  readonly images = inject(StampImages);

  readonly files = signal<EditorFile[]>([]);
  readonly pages = signal<EditorPage[]>([]);
  readonly stamps = signal<PlacedStamp[]>([]);

  readonly kept = computed(() => this.pages().filter((p) => !p.deleted));
  /** The stamps that will be saved: those of deleted pages wait for an undo. */
  readonly placed = computed(() => {
    const kept = new Set(this.kept().map((p) => p.key));
    return this.stamps().filter((s) => kept.has(s.page));
  });
  readonly perPage = computed(() => {
    const counts = new Map<string, number>();
    for (const s of this.stamps()) counts.set(s.page, (counts.get(s.page) ?? 0) + 1);
    return counts;
  });
  private added = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.files().forEach((f) => this.renderer.release(f.bytes)));
  }

  // Files.

  async add(list: readonly File[]): Promise<Skipped[]> {
    const { sources, skipped } = await readPdfs(list);
    const files: EditorFile[] = [];
    for (const source of sources) {
      const boxes = await pageBoxes(source.bytes);
      files.push({ ...source, boxes, color: COLORS[this.added++ % COLORS.length] });
    }
    this.files.update((all) => [...all, ...files]);
    this.pages.update((all) => [
      ...all,
      ...files.flatMap((file) =>
        file.boxes.map((_, index) => ({ key: newId(), file, index, rotate: 0, deleted: false })),
      ),
    ]);
    return skipped;
  }

  removeFile(file: EditorFile): void {
    const gone = new Set(
      this.pages()
        .filter((p) => p.file === file)
        .map((p) => p.key),
    );
    this.files.update((all) => all.filter((f) => f !== file));
    this.pages.update((all) => all.filter((p) => !gone.has(p.key)));
    this.stamps.update((all) => all.filter((s) => !gone.has(s.page)));
    this.renderer.release(file.bytes);
  }

  /** Moving a file moves its pages as a block; each file's own page order stays. */
  moveFile(from: number, to: number): void {
    const files = [...this.files()];
    moveItemInArray(files, from, to);
    this.files.set(files);
    this.sortPages(() => 0);
  }

  // Pages.

  /** By file, then by `within` for the pages of one file. */
  private sortPages(within: (a: EditorPage, b: EditorPage) => number): void {
    const rank = new Map(this.files().map((f, i) => [f, i]));
    this.pages.update((all) =>
      [...all].sort((a, b) => rank.get(a.file)! - rank.get(b.file)! || within(a, b)),
    );
  }

  movePage(from: number, to: number): void {
    const pages = [...this.pages()];
    moveItemInArray(pages, from, to);
    this.pages.set(pages);
  }

  setDeleted(keys: ReadonlySet<string>, deleted: boolean): void {
    this.pages.update((all) => all.map((p) => (keys.has(p.key) ? { ...p, deleted } : p)));
  }

  /** Turns pages, and the images on them along. */
  turn(keys: ReadonlySet<string>, by: number): void {
    this.stamps.update((all) =>
      all.map((s) => {
        if (!keys.has(s.page)) return s;
        const { x, y, width } = turnRect(this.rectOf(s), by);
        return { ...s, x, y, width, turn: s.turn + by };
      }),
    );
    this.pages.update((all) =>
      all.map((p) => (keys.has(p.key) ? { ...p, rotate: p.rotate + by } : p)),
    );
  }

  readonly changed = computed(() => {
    const original = this.files().flatMap((f) => f.boxes.map((_, i) => `${f.id}:${i}`));
    return this.pages().some(
      (p, i) => `${p.file.id}:${p.index}` !== original[i] || p.deleted || isTurned(p),
    );
  });

  /** Pages back in their files' order, upright, none deleted. Placed images stay on them. */
  resetPages(): void {
    for (const p of this.pages()) if (p.rotate) this.turn(new Set([p.key]), -p.rotate);
    this.setDeleted(new Set(this.pages().map((p) => p.key)), false);
    this.sortPages((a, b) => a.index - b.index);
  }

  /** The page's size as shown, in points. */
  boxOf(page: EditorPage): PageBox {
    const { width, height } = page.file.boxes[page.index];
    return sideways(page.rotate) ? { width: height, height: width } : { width, height };
  }

  // Stamps.

  /** The stamp's box, its height from its image's ratio. */
  rectOf(s: PlacedStamp): ShownRect {
    const image = this.images.all().find((i) => i.id === s.image);
    const page = this.pages().find((p) => p.key === s.page);
    if (!image || !page) return { ...s, height: s.width };
    const box = this.boxOf(page);
    const ratio = sideways(s.turn) ? image.width / image.height : image.height / image.width;
    return { x: s.x, y: s.y, width: s.width, height: (s.width * box.width * ratio) / box.height };
  }

  /** Keeps the stamp on its page: not too small, not taller than the page, inside it. */
  private fit(s: PlacedStamp): PlacedStamp {
    let width = Math.min(Math.max(s.width, MIN_WIDTH), 1);
    const ratio = this.rectOf({ ...s, width: 1 }).height;
    if (width * ratio > 1) width = 1 / ratio;
    const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(max, 0));
    return { ...s, width, x: clamp(s.x, 1 - width), y: clamp(s.y, 1 - width * ratio) };
  }

  /** Drops `image`, upright, in the middle of `page`; returns the stamp's id. */
  place(image: StampImage, page: string): string {
    const id = newId();
    const s = this.fit({ id, image: image.id, page, x: 0, y: 0, width: START_WIDTH, turn: 0 });
    const { width, height } = this.rectOf(s);
    this.stamps.update((all) => [...all, { ...s, x: (1 - width) / 2, y: (1 - height) / 2 }]);
    return id;
  }

  updateStamp(id: string, change: (s: PlacedStamp) => Partial<PlacedStamp>): void {
    this.stamps.update((all) =>
      all.map((s) => (s.id === id ? this.fit({ ...s, ...change(s) }) : s)),
    );
  }

  removeStamp(id: string): void {
    this.stamps.update((all) => all.filter((s) => s.id !== id));
  }

  /** Copies the stamp, at the same spot, onto every other page kept. */
  copyToAll(stamp: PlacedStamp): void {
    const copies = this.kept()
      .filter((p) => p.key !== stamp.page)
      .map((p) => this.fit({ ...stamp, id: newId(), page: p.key }));
    this.stamps.update((all) => [...all, ...copies]);
  }

  removeImage(image: StampImage): void {
    this.stamps.update((all) => all.filter((s) => s.image !== image.id));
    this.images.remove(image);
  }

  // Saving.

  sources(): Record<string, Uint8Array> {
    return Object.fromEntries(this.files().map((f) => [f.id, f.bytes]));
  }

  picks(pages: readonly EditorPage[]): PagePick[] {
    return pages.map((p) => ({
      source: p.file.id,
      index: p.index,
      rotate: p.rotate,
      stamps: this.stamps()
        .filter((s) => s.page === p.key)
        .map((s) => ({ ...this.rectOf(s), image: s.image, turn: s.turn })),
    }));
  }

  imageInputs(): Record<string, ImageInput> {
    return Object.fromEntries(
      this.images.all().map((i) => [i.id, { bytes: i.bytes, type: i.type }]),
    );
  }
}

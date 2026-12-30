import { EncryptedPDFError, PDFDocument, PDFImage, PDFPage, degrees } from 'pdf-lib';

import { ImageType } from './files';

// Everything the tools do to PDFs, with pdf-lib, on bytes in memory.

export type PdfReadError = 'encrypted' | 'invalid';

/** Thrown by `pageCount` when a file can't be used. */
export class PdfError extends Error {
  constructor(readonly reason: PdfReadError) {
    super(reason);
  }
}

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    throw new PdfError(e instanceof EncryptedPDFError ? 'encrypted' : 'invalid');
  }
}

/** The number of pages, or a `PdfError` for a damaged or password-protected file. */
export async function pageCount(bytes: Uint8Array): Promise<number> {
  const count = (await load(bytes)).getPageCount();
  if (count === 0) throw new PdfError('invalid');
  return count;
}

/** One page of the output: page `index` (0-based) of source `source`, turned by `rotate`. */
export interface PagePick {
  source: string;
  index: number;
  /** Degrees clockwise, a multiple of 90, added to the page's own rotation. */
  rotate?: number;
  /** Images drawn on the page, placed on it as shown once turned. */
  stamps?: readonly Stamp[];
}

const normalize = (angle: number) => ((angle % 360) + 360) % 360;

/** Turns `page` as `pick` says, then draws its images; `embedded` keeps each image once per file. */
async function finish(
  doc: PDFDocument,
  page: PDFPage,
  pick: PagePick,
  images: Record<string, ImageInput>,
  embedded: Map<string, PDFImage>,
): Promise<void> {
  if (pick.rotate) page.setRotation(degrees(normalize(page.getRotation().angle + pick.rotate)));
  for (const stamp of pick.stamps ?? []) {
    let image = embedded.get(stamp.image);
    if (!image) {
      const input = images[stamp.image];
      image =
        input.type === 'jpg' ? await doc.embedJpg(input.bytes) : await doc.embedPng(input.bytes);
      embedded.set(stamp.image, image);
    }
    // Seen from where the image is upright, both the page and the image are turned back.
    const turn = stamp.turn ?? 0;
    const rect = turnRect(stamp, -turn);
    const at = stampPlacement(rect, page.getCropBox(), page.getRotation().angle - turn);
    page.drawImage(image, { ...at, rotate: degrees(at.rotate) });
  }
}

async function build(
  docs: Map<string, PDFDocument>,
  picks: readonly PagePick[],
  images: Record<string, ImageInput>,
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const embedded = new Map<string, PDFImage>();
  // One copyPages per source (it copies shared resources once), then placed in order.
  const copied = new Map<string, PDFPage[]>();
  for (const [id, doc] of docs) {
    const indices = picks.filter((p) => p.source === id).map((p) => p.index);
    if (indices.length) copied.set(id, await out.copyPages(doc, indices));
  }
  for (const pick of picks) {
    const page = out.addPage(copied.get(pick.source)!.shift()!);
    await finish(out, page, pick, images, embedded);
  }
  return out.save();
}

async function loadUsed(
  sources: Record<string, Uint8Array>,
  picks: readonly PagePick[],
): Promise<Map<string, PDFDocument>> {
  const docs = new Map<string, PDFDocument>();
  for (const id of new Set(picks.map((p) => p.source))) docs.set(id, await load(sources[id]));
  return docs;
}

/**
 * A PDF of `picks`, in order, from `sources` (id → bytes), with their images
 * (`images`, by id) drawn on them. A file whose pages are all there, in order,
 * is changed in place: that keeps its bookmarks and form fields, which copying
 * pages into a new file loses.
 */
export async function assemble(
  sources: Record<string, Uint8Array>,
  picks: readonly PagePick[],
  images: Record<string, ImageInput> = {},
): Promise<Uint8Array> {
  const docs = await loadUsed(sources, picks);
  const [doc] = docs.values();
  const whole =
    docs.size === 1 &&
    picks.length === doc.getPageCount() &&
    picks.every((pick, i) => pick.index === i);
  if (!whole) return build(docs, picks, images);
  const embedded = new Map<string, PDFImage>();
  for (const [i, page] of doc.getPages().entries()) {
    await finish(doc, page, picks[i], images, embedded);
  }
  return doc.save();
}

/** One PDF per group of pages, loading each source once. */
export async function assembleEach(
  sources: Record<string, Uint8Array>,
  groups: readonly (readonly PagePick[])[],
  images: Record<string, ImageInput> = {},
): Promise<Uint8Array[]> {
  const docs = await loadUsed(sources, groups.flat());
  const out: Uint8Array[] = [];
  for (const picks of groups) out.push(await build(docs, picks, images));
  return out;
}

// Images → PDF.

export type PageSize = 'a4' | 'letter' | 'fit';
export type Orientation = 'auto' | 'portrait' | 'landscape';
export type Margin = 'none' | 'small' | 'large';

export interface ImageLayoutOptions {
  size: PageSize;
  orientation: Orientation;
  margin: Margin;
}

/** In PDF points (1/72 in): the page, and where the image sits on it. */
export interface ImageLayout {
  pageWidth: number;
  pageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const MM = 72 / 25.4;
const SIZES = { a4: [210 * MM, 297 * MM], letter: [612, 792] } as const;
export const MARGINS: Record<Margin, number> = { none: 0, small: 10 * MM, large: 20 * MM };
/** "Fit image" pages: an image pixel is a CSS pixel (96 per inch). */
const PX = 72 / 96;

/**
 * Where an image of `w`×`h` pixels goes: scaled to fit inside the margins
 * (never stretched), centred. "Fit image" makes the page the image's size,
 * without margins; "auto" orientation follows the image.
 */
export function imageLayout(w: number, h: number, opts: ImageLayoutOptions): ImageLayout {
  if (opts.size === 'fit') {
    return { pageWidth: w * PX, pageHeight: h * PX, x: 0, y: 0, width: w * PX, height: h * PX };
  }
  const [short, long] = SIZES[opts.size];
  const landscape = opts.orientation === 'landscape' || (opts.orientation === 'auto' && w > h);
  const [pageWidth, pageHeight] = landscape ? [long, short] : [short, long];
  const margin = MARGINS[opts.margin];
  const scale = Math.min((pageWidth - 2 * margin) / w, (pageHeight - 2 * margin) / h);
  const width = w * scale;
  const height = h * scale;
  return {
    pageWidth,
    pageHeight,
    x: (pageWidth - width) / 2,
    y: (pageHeight - height) / 2,
    width,
    height,
  };
}

export interface ImageInput {
  bytes: Uint8Array;
  type: ImageType;
}

/** Thrown by `imagesToPdf` for an image it can't read: `index` in its input. */
export class ImageError extends Error {
  constructor(readonly index: number) {
    super(`image ${index} unreadable`);
  }
}

// Images placed on pages (signatures).

/** A page as it is shown (its /Rotate applied), in points. */
export interface PageBox {
  width: number;
  height: number;
}

const quarterTurns = (angle: number) => normalize(Math.round(angle / 90) * 90);

/** Each page's size as shown, for laying images out over pdf.js' rendering. */
export async function pageBoxes(bytes: Uint8Array): Promise<PageBox[]> {
  return (await load(bytes)).getPages().map((page) => {
    const { width, height } = page.getCropBox();
    return quarterTurns(page.getRotation().angle) % 180
      ? { width: height, height: width }
      : { width, height };
  });
}

/** A box as fractions (0–1) of the page as shown, from its top left corner. */
export interface ShownRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where pdf-lib draws an image: its bottom left corner, size, and counter-clockwise turn. */
export interface Placement {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
}

/**
 * Maps `rect`, seen on a page shown turned clockwise by `rotation`, onto the
 * page's own coordinates (`box`, its crop box: y up, from the bottom left), so
 * the image ends up where it was placed and upright as shown.
 */
export function stampPlacement(
  rect: ShownRect,
  box: { x: number; y: number; width: number; height: number },
  rotation: number,
): Placement {
  const turn = quarterTurns(rotation);
  const [shownW, shownH] = turn % 180 ? [box.height, box.width] : [box.width, box.height];
  const left = rect.x * shownW;
  const bottom = (rect.y + rect.height) * shownH; // from the top, as shown
  const { width: W, height: H } = box;
  const [x, y] =
    turn === 0
      ? [left, H - bottom]
      : turn === 90
        ? [bottom, left]
        : turn === 180
          ? [W - left, bottom]
          : [W - bottom, H - left];
  return {
    x: box.x + x,
    y: box.y + y,
    width: rect.width * shownW,
    height: rect.height * shownH,
    rotate: turn,
  };
}

/** `rect` once the page under it is turned clockwise by `by` (a multiple of 90). */
export function turnRect(rect: ShownRect, by: number): ShownRect {
  let { x, y, width, height } = rect;
  for (let turn = quarterTurns(by); turn > 0; turn -= 90) {
    [x, y, width, height] = [1 - y - height, x, height, width];
  }
  return { x, y, width, height };
}

/** Image `image` drawn at `rect`, turned clockwise by `turn` (a multiple of 90) as shown. */
export interface Stamp extends ShownRect {
  image: string;
  turn?: number;
}

/** One page per image, in order. Throws `ImageError` on an unreadable image. */
export async function imagesToPdf(
  images: readonly ImageInput[],
  opts: ImageLayoutOptions,
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const [i, image] of images.entries()) {
    let embedded;
    try {
      embedded =
        image.type === 'jpg' ? await out.embedJpg(image.bytes) : await out.embedPng(image.bytes);
    } catch {
      throw new ImageError(i);
    }
    const at = imageLayout(embedded.width, embedded.height, opts);
    const page = out.addPage([at.pageWidth, at.pageHeight]);
    page.drawImage(embedded, { x: at.x, y: at.y, width: at.width, height: at.height });
  }
  return out.save();
}

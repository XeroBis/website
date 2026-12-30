import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { PdfRenderer } from '../pdf/renderer';
import { FileButton } from '../ui/files';
import { SignaturePad } from '../ui/signature-pad';
import { EditorFile, EditorPage, PdfDocument, PlacedStamp } from './pdf-document';
import { StampImage } from './stamp-images';

interface Drag {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  /** The page on screen, in CSS pixels. */
  pageWidth: number;
  pageHeight: number;
  from: PlacedStamp;
}

/** How to draw an image turned inside a box: its size as % of the box, and the turn. */
interface Turned {
  width: number;
  height: number;
  transform: string;
}

/** The page's render width, in CSS pixels. */
const VIEW_WIDTH = 900;

/** `ratio` is the box's width over its height, on screen. */
function turned(ratio: number, turn: number): Turned {
  const [width, height] = turn % 180 ? [100 / ratio, 100 * ratio] : [100, 100];
  return { width, height, transform: `translate(-50%, -50%) rotate(${turn}deg)` };
}

/** One page of the PDF editor drawn large, with the images to place on it. */
@Component({
  selector: 'ab-page-editor',
  imports: [FileButton, Icon, SignaturePad, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './page-editor.html',
})
export class PageEditor {
  readonly page = input.required<EditorPage>();
  readonly goTo = output<EditorPage>();
  readonly closed = output<void>();
  readonly imagesPicked = output<File[]>();

  private readonly renderer = inject(PdfRenderer);
  protected readonly doc = inject(PdfDocument);
  private readonly back = viewChild.required<ElementRef<HTMLElement>>('back');

  private readonly file = computed<EditorFile>(() => this.page().file);
  private readonly index = computed(() => this.page().index);
  private readonly key = computed(() => this.page().key);
  /** The selected stamp's id; another page starts with none. */
  protected readonly selected = linkedSignal<string, string | null>({
    source: this.key,
    computation: () => null,
  });
  protected readonly drawing = signal(false);
  protected readonly pageUrl = signal<string | null>(null);
  private drag: Drag | null = null;
  private rendered = 0;

  protected readonly position = computed(() =>
    this.doc.kept().findIndex((p) => p.key === this.key()),
  );
  protected readonly box = computed(() => this.doc.boxOf(this.page()));
  protected readonly sheet = computed(() =>
    turned(this.box().width / this.box().height, this.page().rotate),
  );

  /** The page's stamps, with their box and image. */
  protected readonly shown = computed(() => {
    const images = new Map(this.doc.images.all().map((i) => [i.id, i]));
    const box = this.box();
    return this.doc
      .stamps()
      .filter((s) => s.page === this.key())
      .map((stamp) => {
        const rect = this.doc.rectOf(stamp);
        const ratio = (rect.width * box.width) / (rect.height * box.height);
        const url = images.get(stamp.image)!.url;
        return { stamp, rect, url, image: turned(ratio, stamp.turn) };
      });
  });

  protected readonly selectedStamp = computed(
    () => this.doc.stamps().find((s) => s.id === this.selected()) ?? null,
  );

  constructor() {
    effect(() => {
      const bytes = this.file().bytes;
      const index = this.index();
      untracked(() => void this.renderPage(bytes, index));
    });
    // The keyboard (and the scroll) start at the top of this view.
    afterNextRender(() => this.back().nativeElement.focus());
    inject(DestroyRef).onDestroy(() => {
      this.rendered++;
      this.show(null);
    });
  }

  private async renderPage(bytes: Uint8Array, index: number): Promise<void> {
    const ticket = ++this.rendered;
    this.show(null);
    try {
      const blob = await this.renderer.thumbnail(bytes, index, VIEW_WIDTH);
      if (ticket === this.rendered) this.show(URL.createObjectURL(blob));
    } catch {
      // The page stays blank; saving still works.
    }
  }

  private show(url: string | null): void {
    const old = this.pageUrl();
    if (old) URL.revokeObjectURL(old);
    this.pageUrl.set(url);
  }

  protected step(by: number): void {
    const page = this.doc.kept()[this.position() + by];
    if (page) this.goTo.emit(page);
  }

  // Images.

  protected async addDrawing(blob: Blob): Promise<void> {
    this.drawing.set(false);
    const image = await this.doc.images.addDrawing(blob);
    if (image) this.place(image);
  }

  protected place(image: StampImage): void {
    this.selected.set(this.doc.place(image, this.key()));
  }

  protected setStrength(image: StampImage, event: Event): Promise<void> {
    return this.doc.images.clean(image, { strength: +(event.target as HTMLInputElement).value });
  }

  // Stamps.

  protected removeStamp(id: string): void {
    this.doc.removeStamp(id);
    if (this.selected() === id) this.selected.set(null);
  }

  protected grab(event: PointerEvent, stamp: PlacedStamp, mode: Drag['mode']): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const el = event.currentTarget as HTMLElement;
    const page = el.closest<HTMLElement>('.sign-page')!.getBoundingClientRect();
    el.setPointerCapture?.(event.pointerId);
    el.closest<HTMLElement>('.stamp')?.focus({ preventScroll: true });
    this.selected.set(stamp.id);
    this.drag = {
      id: stamp.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      pageWidth: page.width,
      pageHeight: page.height,
      from: stamp,
    };
  }

  protected dragTo(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || !drag.pageWidth || !drag.pageHeight) return;
    const dx = (event.clientX - drag.startX) / drag.pageWidth;
    const dy = (event.clientY - drag.startY) / drag.pageHeight;
    const { from } = drag;
    if (drag.mode === 'move') {
      this.doc.updateStamp(drag.id, () => ({ x: from.x + dx, y: from.y + dy }));
    } else {
      // The corner follows whichever way the pointer went further; the ratio is kept.
      const ratio = this.doc.rectOf({ ...from, width: 1 }).height;
      const width = Math.max(from.width + dx, from.width + dy / ratio);
      this.doc.updateStamp(drag.id, () => ({ width: Math.min(width, 1 - from.x) }));
    }
  }

  protected letGo(): void {
    this.drag = null;
  }

  /** Arrows move (Shift: further), + and − resize, Delete removes. */
  protected pressed(event: KeyboardEvent, stamp: PlacedStamp): void {
    const step = event.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      this.doc.updateStamp(stamp.id, (s) => ({ x: s.x + move[0], y: s.y + move[1] }));
    } else if (event.key === '+' || event.key === '=') {
      this.doc.updateStamp(stamp.id, (s) => ({ width: s.width * 1.1 }));
    } else if (event.key === '-') {
      this.doc.updateStamp(stamp.id, (s) => ({ width: s.width / 1.1 }));
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      return this.removeStamp(stamp.id);
    } else {
      return;
    }
    event.preventDefault();
    this.selected.set(stamp.id);
  }
}

import { afterNextRender, Directive, ElementRef, inject, input, signal } from '@angular/core';
import {
  clampPanelPosition,
  loadPanelPosition,
  PanelPosition,
  savePanelPosition,
} from '../../../util/panel-position.util';

/** Below this width the panel is the stylesheet's bottom bar and doesn't move. */
const DESKTOP_QUERY = '(min-width: 901px)';
/** Gap kept between the panel and the viewport's edges, in pixels. */
const EDGE_MARGIN = 16;

function isDesktop(): boolean {
  return typeof matchMedia === 'function' && matchMedia(DESKTOP_QUERY).matches;
}

/** A `position: fixed` panel the user drags by its `[data-drag-handle]` element
 * on desktop. Its position is kept in localStorage under the given key and stays
 * inside the viewport, below the sticky site header. Until it is first dragged
 * the panel keeps the place its stylesheet gives it. */
@Directive({
  selector: '[abDraggablePanel]',
  host: {
    '[style.left.px]': 'position()?.x ?? null',
    '[style.top.px]': 'position()?.y ?? null',
    '[style.right]': "position() ? 'auto' : null",
    '[style.max-height.px]': 'maxHeight()',
    '(pointerdown)': 'grab($event)',
    '(pointermove)': 'move($event)',
    '(pointerup)': 'drop($event)',
    '(pointercancel)': 'drop($event)',
    '(window:resize)': 'keepInView()',
  },
})
export class DraggablePanelDirective {
  /** localStorage key of the remembered position. */
  readonly storageKey = input.required<string>({ alias: 'abDraggablePanel' });
  readonly position = signal<PanelPosition | null>(null);
  /** Lets the panel scroll its content rather than grow past the viewport's bottom. */
  readonly maxHeight = signal<number | null>(null);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  /** Pointer offset inside the panel while it is dragged. */
  private grabOffset: PanelPosition | null = null;

  constructor() {
    afterNextRender(() => this.keepInView());
  }

  grab(event: PointerEvent): void {
    const handle = (event.target as Element | null)?.closest('[data-drag-handle]');
    if (!isDesktop() || event.button !== 0 || !handle || !this.host.contains(handle)) {
      return;
    }
    const rect = this.host.getBoundingClientRect();
    this.grabOffset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    this.host.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  move(event: PointerEvent): void {
    if (!this.grabOffset) {
      return;
    }
    this.place({ x: event.clientX - this.grabOffset.x, y: event.clientY - this.grabOffset.y });
  }

  drop(event: PointerEvent): void {
    if (!this.grabOffset) {
      return;
    }
    this.grabOffset = null;
    this.host.releasePointerCapture?.(event.pointerId);
    const position = this.position();
    if (position) {
      savePanelPosition(this.storageKey(), position);
    }
  }

  /** Puts the panel back inside the viewport (first render, window resize),
   * or hands it back to the stylesheet on phones. */
  keepInView(): void {
    if (!isDesktop()) {
      this.grabOffset = null;
      this.position.set(null);
      this.maxHeight.set(null);
      return;
    }
    const position = this.position() ?? loadPanelPosition(this.storageKey());
    if (position) {
      this.place(position);
    }
  }

  private place(position: PanelPosition): void {
    const header = document.querySelector('ab-header')?.getBoundingClientRect().bottom ?? 0;
    const clamped = clampPanelPosition(
      position,
      { width: this.host.offsetWidth, height: this.host.offsetHeight },
      {
        left: EDGE_MARGIN,
        top: Math.max(header, 0) + EDGE_MARGIN,
        right: window.innerWidth - EDGE_MARGIN,
        bottom: window.innerHeight - EDGE_MARGIN,
      },
    );
    this.position.set(clamped);
    this.maxHeight.set(window.innerHeight - clamped.y - EDGE_MARGIN);
  }
}

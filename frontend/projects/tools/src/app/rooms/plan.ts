import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

import {
  FRONT,
  RoomGeometry,
  bounds,
  distanceToWall,
  pieceAt,
  pieceSize,
  worldBoxes,
} from './geometry';
import { Door, Item, Opening, Rect } from './model';
import { doorEnds, dragOpening, planBounds, solidParts, wallOf } from './openings';
import { themeTick } from './theme-tick';

export type PlanMode = 'items' | 'room';
type Edge = 'l' | 'r' | 't' | 'b' | 'move';

const MIN_RECT = 20;
const GRID = 50;
const CURSOR: Record<Edge, string> = {
  l: 'ew-resize',
  r: 'ew-resize',
  t: 'ns-resize',
  b: 'ns-resize',
  move: 'move',
};

interface View {
  s: number;
  ox: number;
  oy: number;
}

type Drag =
  | { kind: 'item'; id: number; dx: number; dy: number; x0: number; y0: number; moved: boolean }
  | { kind: 'opening'; index: number; grab: number }
  | { kind: 'room'; index: number; edge: Edge; sx: number; sy: number; orig: Rect };

/** The floor plan, drawn on a canvas. In "items" mode pieces are dragged (5 cm snap,
 * Alt for 1 cm); in "room" mode the room's rectangles are moved and resized, and its
 * doors and windows slide along the walls. The page owns the data: this only reports what the pointer asks for. */
@Component({
  selector: 'ab-room-plan',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<canvas #canvas class="plan-canvas"></canvas>`,
  host: { class: 'room-plan' },
})
export class RoomPlan {
  readonly rects = input.required<Rect[]>();
  readonly geometry = input.required<RoomGeometry>();
  readonly openings = input<Opening[]>([]);
  readonly items = input.required<Item[]>();
  readonly mode = input<PlanMode>('items');
  readonly selectedId = input<number | null>(null);
  readonly selectedRect = input(0);
  readonly selectedOpening = input<number | null>(null);
  readonly collisions = input<Set<number>>(new Set());
  /** Pieces outlined in orange: off the floor, or in the way of a door. */
  readonly warned = input<Set<number>>(new Set());

  readonly selectItem = output<number | null>();
  /** Where the pointer wants the piece's centre, snapped; the page keeps it on the floor. */
  readonly moveItem = output<{ id: number; x: number; y: number }>();
  /** A dragged piece was let go; a click that moves nothing doesn't count. */
  readonly dropItem = output<number>();
  readonly selectRect = output<number>();
  readonly changeRect = output<{ index: number; rect: Rect }>();
  readonly selectOpening = output<number>();
  readonly changeOpening = output<{ index: number; opening: Opening }>();

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly theme = themeTick();
  private readonly destroyRef = inject(DestroyRef);
  private readonly size = signal({ w: 0, h: 0 });
  private view: View = { s: 1, ox: 0, oy: 0 };
  private drag: Drag | null = null;
  private frame = 0;

  constructor() {
    afterNextRender(() => {
      const el = this.canvas().nativeElement;
      const observer = new ResizeObserver(() =>
        this.size.set({ w: el.clientWidth, h: el.clientHeight }),
      );
      observer.observe(el);
      el.addEventListener('pointerdown', (e) => this.down(e));
      el.addEventListener('pointermove', (e) => this.move(e));
      el.addEventListener('pointerup', () => this.up());
      el.addEventListener('pointercancel', () => this.up());
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
        cancelAnimationFrame(this.frame);
      });
    });
    effect(() => {
      // Everything the drawing reads, so any change redraws (once per frame).
      this.rects();
      this.geometry();
      this.openings();
      this.items();
      this.mode();
      this.selectedId();
      this.selectedRect();
      this.selectedOpening();
      this.collisions();
      this.warned();
      this.size();
      this.theme();
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.draw());
    });
  }

  // ── drawing ───────────────────────────────────────────────────────────────

  private toPx(x: number, y: number): [number, number] {
    return [this.view.ox + x * this.view.s, this.view.oy + y * this.view.s];
  }

  private toCm(px: number, py: number): [number, number] {
    return [(px - this.view.ox) / this.view.s, (py - this.view.oy) / this.view.s];
  }

  private draw(): void {
    const canvas = this.canvas().nativeElement;
    const { w: cw, h: ch } = this.size();
    if (!cw || !ch) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // The view stays still while a rectangle or a door is dragged, so it doesn't
    // slide away under the pointer as the plan's size changes.
    if (!this.drag || this.drag.kind === 'item') {
      const { bbox, walls } = this.geometry();
      const b = planBounds(bbox, walls, this.openings());
      const pad = 44;
      const bw = Math.max(1, b.x1 - b.x0);
      const bh = Math.max(1, b.y1 - b.y0);
      const s = Math.max(0.01, Math.min((cw - 2 * pad) / bw, (ch - 2 * pad) / bh));
      this.view = { s, ox: (cw - bw * s) / 2 - b.x0 * s, oy: (ch - bh * s) / 2 - b.y0 * s };
    }
    const css = getComputedStyle(canvas);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const colors = {
      floor: color('--ab-surface'),
      grid: color('--ab-border'),
      wall: color('--ab-text'),
      muted: color('--ab-muted'),
      accent: color('--ab-accent'),
      danger: color('--tl-danger'),
      warn: color('--tl-warn'),
    };
    this.drawFloor(ctx, colors);
    if (this.mode() === 'items') this.drawOpenings(ctx, colors);
    ctx.globalAlpha = this.mode() === 'room' ? 0.3 : 1;
    this.drawItems(ctx, colors);
    ctx.globalAlpha = 1;
    if (this.mode() === 'room') {
      this.drawRects(ctx, colors);
      this.drawOpenings(ctx, colors);
    } else this.drawDistances(ctx, colors);
  }

  private drawFloor(ctx: CanvasRenderingContext2D, c: Record<string, string>): void {
    const { cells, walls, bbox: b } = this.geometry();
    const s = this.view.s;
    ctx.save();
    ctx.beginPath();
    for (const cell of cells) {
      const [x, y] = this.toPx(cell.x0, cell.y0);
      ctx.rect(x, y, (cell.x1 - cell.x0) * s, (cell.y1 - cell.y0) * s);
    }
    ctx.fillStyle = c['floor'];
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = c['grid'];
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.ceil(b.x0 / GRID) * GRID; x <= b.x1; x += GRID) {
      const [px] = this.toPx(x, 0);
      ctx.moveTo(px + 0.5, this.toPx(0, b.y0)[1]);
      ctx.lineTo(px + 0.5, this.toPx(0, b.y1)[1]);
    }
    for (let y = Math.ceil(b.y0 / GRID) * GRID; y <= b.y1; y += GRID) {
      const [, py] = this.toPx(0, y);
      ctx.moveTo(this.toPx(b.x0, 0)[0], py + 0.5);
      ctx.lineTo(this.toPx(b.x1, 0)[0], py + 0.5);
    }
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = c['wall'];
    ctx.lineWidth = 3;
    ctx.lineCap = 'square';
    ctx.beginPath();
    for (const w of walls) {
      for (const [a, b] of solidParts(w, this.openings())) {
        ctx.moveTo(...this.alongWall(w.v, w.c, a));
        ctx.lineTo(...this.alongWall(w.v, w.c, b));
      }
    }
    ctx.stroke();
    ctx.lineCap = 'butt';

    // Each wall's length, just outside it.
    ctx.fillStyle = c['muted'];
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const w of walls) {
      const length = w.b - w.a;
      if (length * s < 24) continue;
      const mid = (w.a + w.b) / 2;
      const [mx, my] = w.v ? this.toPx(w.c, mid) : this.toPx(mid, w.c);
      ctx.save();
      ctx.translate(mx + (w.v ? w.n * 12 : 0), my + (w.v ? 0 : w.n * 10));
      if (w.v) ctx.rotate(-Math.PI / 2);
      ctx.fillText(String(Math.round(length)), 0, 0);
      ctx.restore();
    }
  }

  /** The point `along` a vertical wall at x = `c`, or a horizontal one at y = `c`. */
  private alongWall(vertical: boolean, c: number, along: number): [number, number] {
    return vertical ? this.toPx(c, along) : this.toPx(along, c);
  }

  /** Windows as thin double lines, doors with their swing. One off the walls shows,
   * dashed and orange, while the room's shape is edited. */
  private drawOpenings(ctx: CanvasRenderingContext2D, c: Record<string, string>): void {
    const editing = this.mode() === 'room';
    ctx.save();
    this.openings().forEach((o, i) => {
      const attached = !!wallOf(this.geometry().walls, o);
      if (!attached && !editing) return;
      const on = editing && i === this.selectedOpening();
      const p = this.alongWall(o.vertical, o.c, o.at);
      const q = this.alongWall(o.vertical, o.c, o.at + o.w);
      const line = (from: [number, number], to: [number, number], width: number) => {
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(...from);
        ctx.lineTo(...to);
        ctx.stroke();
      };
      if (on) {
        ctx.globalAlpha = 0.3;
        ctx.strokeStyle = c['accent'];
        line(p, q, 14);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = !attached ? c['warn'] : on ? c['accent'] : c['wall'];
      if (!attached) {
        ctx.setLineDash([6, 4]);
        line(p, q, 4);
        ctx.setLineDash([]);
      } else if (o.kind === 'window') {
        const [ox, oy] = o.vertical ? [3, 0] : [0, 3];
        ctx.fillStyle = c['floor'];
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.rect(p[0] - ox, p[1] - oy, q[0] - p[0] + 2 * ox, q[1] - p[1] + 2 * oy);
        ctx.fill();
        ctx.stroke();
      } else {
        this.drawDoor(ctx, o, line);
      }
    });
    ctx.restore();
  }

  private drawDoor(
    ctx: CanvasRenderingContext2D,
    door: Door,
    line: (from: [number, number], to: [number, number], width: number) => void,
  ): void {
    const { hinge, free } = doorEnds(door);
    const h = this.alongWall(door.vertical, door.c, hinge);
    const f = this.alongWall(door.vertical, door.c, free);
    const reach = door.c + (door.opens === 'in' ? -door.n : door.n) * door.w;
    const open = this.alongWall(door.vertical, reach, hinge);
    line(h, open, 2);
    const from = Math.atan2(open[1] - h[1], open[0] - h[0]);
    const to = Math.atan2(f[1] - h[1], f[0] - h[0]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    // A quarter turn, whichever way round it is.
    ctx.arc(...h, door.w * this.view.s, from, to, Math.sin(to - from) < 0);
    ctx.stroke();
  }

  private drawItems(ctx: CanvasRenderingContext2D, c: Record<string, string>): void {
    const s = this.view.s;
    const base = ctx.globalAlpha;
    const items = [...this.items()].sort((a, b) => a.z - b.z);
    for (const item of items) {
      const b = bounds(item);
      const [x0, y0] = this.toPx(b.x0, b.y0);
      const pw = (b.x1 - b.x0) * s;
      const ph = (b.y1 - b.y0) * s;
      const [cx, cy] = this.toPx(item.x, item.y);
      const on = item.id === this.selectedId() && this.mode() === 'items';
      const bad = this.collisions().has(item.id);
      const off = this.warned().has(item.id);

      ctx.globalAlpha = base * (item.z > 0 ? 0.55 : 0.9);
      // Box by box, the highest last, then every outline, so a table shows its legs.
      const parts = worldBoxes(item).sort((p, q) => p.z1 - q.z1);
      const areas = parts.map((p): [number, number, number, number] => [
        ...this.toPx(p.x0, p.y0),
        (p.x1 - p.x0) * s,
        (p.y1 - p.y0) * s,
      ]);
      areas.forEach((area, i) => {
        ctx.fillStyle = parts[i].color;
        ctx.fillRect(...area);
      });
      ctx.globalAlpha = base;
      if (parts.length > 1) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgb(0 0 0 / 45%)';
        for (const area of areas) ctx.strokeRect(...area);
      }
      ctx.lineWidth = on || bad || off ? 2.5 : 1.5;
      ctx.strokeStyle = bad ? c['danger'] : off ? c['warn'] : on ? c['wall'] : 'rgb(0 0 0 / 45%)';
      if (item.z > 0) ctx.setLineDash([6, 4]);
      ctx.strokeRect(x0, y0, pw, ph);
      ctx.setLineDash([]);

      // A short bar along the front edge.
      const [fx, fy] = FRONT[item.rot];
      ctx.strokeStyle = 'rgb(0 0 0 / 55%)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      if (fy) {
        const yy = cy + fy * (ph / 2 - 4);
        ctx.moveTo(cx - pw * 0.2, yy);
        ctx.lineTo(cx + pw * 0.2, yy);
      } else {
        const xx = cx + fx * (pw / 2 - 4);
        ctx.moveTo(xx, cy - ph * 0.2);
        ctx.lineTo(xx, cy + ph * 0.2);
      }
      ctx.stroke();

      const size = pieceSize(item.boxes);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, pw, ph);
      ctx.clip();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#111';
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.fillText(item.name, cx, cy - 7);
      ctx.fillStyle = '#333';
      ctx.font = '11px Inter, system-ui, sans-serif';
      const raised = item.z > 0 ? ` @${Math.round(item.z)}` : '';
      ctx.fillText(`${size.w}×${size.d}×${size.h}${raised}`, cx, cy + 8);
      ctx.restore();
    }
  }

  /** Dashed lines from the selected piece to the nearest wall on each side. */
  private drawDistances(ctx: CanvasRenderingContext2D, c: Record<string, string>): void {
    const item = this.items().find((i) => i.id === this.selectedId());
    if (!item) return;
    const b = bounds(item);
    const rays: [number, number, number, number][] = [
      [b.x0, item.y, -1, 0],
      [b.x1, item.y, 1, 0],
      [item.x, b.y0, 0, -1],
      [item.x, b.y1, 0, 1],
    ];
    ctx.save();
    ctx.strokeStyle = c['accent'];
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [x, y, dx, dy] of rays) {
      const gap = distanceToWall(this.geometry().walls, x, y, dx, dy);
      if (!Number.isFinite(gap) || gap < 0.5) continue;
      const [px, py] = this.toPx(x, y);
      const [qx, qy] = this.toPx(x + dx * gap, y + dy * gap);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
      const label = String(Math.round(gap));
      const mx = (px + qx) / 2;
      const my = (py + qy) / 2;
      const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = c['floor'];
      ctx.fillRect(mx - tw / 2, my - 8, tw, 16);
      ctx.fillStyle = c['accent'];
      ctx.fillText(label, mx, my);
    }
    ctx.restore();
  }

  private drawRects(ctx: CanvasRenderingContext2D, c: Record<string, string>): void {
    const s = this.view.s;
    ctx.save();
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    this.rects().forEach((r, i) => {
      const [x, y] = this.toPx(r.x, r.y);
      const w = r.w * s;
      const h = r.d * s;
      const on = i === this.selectedRect();
      ctx.globalAlpha = on ? 0.16 : 0.06;
      ctx.fillStyle = c['accent'];
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = c['accent'];
      ctx.lineWidth = on ? 2 : 1;
      ctx.setLineDash(on ? [] : [5, 4]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      ctx.fillStyle = c['accent'];
      ctx.fillText(`#${i + 1}  ${r.w}×${r.d}`, x + w / 2, y + h / 2);
      if (!on) return;
      const handles = [
        [x, y + h / 2],
        [x + w, y + h / 2],
        [x + w / 2, y],
        [x + w / 2, y + h],
      ];
      for (const [hx, hy] of handles) {
        ctx.fillStyle = c['floor'];
        ctx.fillRect(hx - 4, hy - 4, 8, 8);
        ctx.strokeRect(hx - 4, hy - 4, 8, 8);
      }
    });
    ctx.restore();
  }

  // ── pointer ───────────────────────────────────────────────────────────────

  private point(e: PointerEvent): [number, number] {
    const r = this.canvas().nativeElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** A rectangle's edge (to resize) or inside (to move); the selected one first. */
  private hitRect(px: number, py: number): { index: number; edge: Edge } | null {
    const T = 7;
    const rects = this.rects();
    const order = [this.selectedRect(), ...rects.keys()].filter(
      (v, k, all) => all.indexOf(v) === k && rects[v],
    );
    for (const index of order) {
      const r = rects[index];
      const [x0, y0] = this.toPx(r.x, r.y);
      const [x1, y1] = this.toPx(r.x + r.w, r.y + r.d);
      const inX = px >= x0 - T && px <= x1 + T;
      const inY = py >= y0 - T && py <= y1 + T;
      if (inY && Math.abs(px - x0) < T) return { index, edge: 'l' };
      if (inY && Math.abs(px - x1) < T) return { index, edge: 'r' };
      if (inX && Math.abs(py - y0) < T) return { index, edge: 't' };
      if (inX && Math.abs(py - y1) < T) return { index, edge: 'b' };
    }
    for (const index of order) {
      const r = rects[index];
      const [x0, y0] = this.toPx(r.x, r.y);
      const [x1, y1] = this.toPx(r.x + r.w, r.y + r.d);
      if (px > x0 && px < x1 && py > y0 && py < y1) return { index, edge: 'move' };
    }
    return null;
  }

  /** The door or window under the pointer; the selected one first. */
  private hitOpening(px: number, py: number): number | null {
    const T = 9;
    const openings = this.openings();
    const hit = (o: Opening) => {
      const [x0, y0] = this.alongWall(o.vertical, o.c, o.at);
      const [x1, y1] = this.alongWall(o.vertical, o.c, o.at + o.w);
      return o.vertical
        ? Math.abs(px - x0) < T && py >= y0 && py <= y1
        : Math.abs(py - y0) < T && px >= x0 && px <= x1;
    };
    const selected = this.selectedOpening();
    if (selected !== null && openings[selected] && hit(openings[selected])) return selected;
    const index = openings.findIndex(hit);
    return index < 0 ? null : index;
  }

  private down(e: PointerEvent): void {
    const [px, py] = this.point(e);
    const [x, y] = this.toCm(px, py);
    const el = this.canvas().nativeElement;
    if (this.mode() === 'room') {
      const index = this.hitOpening(px, py);
      if (index !== null) {
        const o = this.openings()[index];
        this.selectOpening.emit(index);
        this.drag = { kind: 'opening', index, grab: o.at + o.w / 2 - (o.vertical ? y : x) };
        el.setPointerCapture(e.pointerId);
        return;
      }
      const hit = this.hitRect(px, py);
      if (!hit) return;
      this.selectRect.emit(hit.index);
      this.drag = { kind: 'room', ...hit, sx: x, sy: y, orig: { ...this.rects()[hit.index] } };
      el.setPointerCapture(e.pointerId);
      return;
    }
    const item = pieceAt(this.items(), x, y);
    this.selectItem.emit(item?.id ?? null);
    if (!item) return;
    this.drag = {
      kind: 'item',
      id: item.id,
      dx: item.x - x,
      dy: item.y - y,
      x0: item.x,
      y0: item.y,
      moved: false,
    };
    el.setPointerCapture(e.pointerId);
  }

  private move(e: PointerEvent): void {
    const [px, py] = this.point(e);
    const [x, y] = this.toCm(px, py);
    const step = e.altKey ? 1 : 5;
    const snap = (v: number) => Math.round(v / step) * step;
    const drag = this.drag;
    if (!drag) {
      const opening = this.mode() === 'room' ? this.hitOpening(px, py) : null;
      if (opening !== null) {
        const { vertical } = this.openings()[opening];
        this.canvas().nativeElement.style.cursor = vertical ? 'ns-resize' : 'ew-resize';
        return;
      }
      const cursor =
        this.mode() === 'room'
          ? CURSOR[this.hitRect(px, py)?.edge ?? 'move']
          : pieceAt(this.items(), x, y)
            ? 'move'
            : 'default';
      const hover = this.mode() === 'room' ? !!this.hitRect(px, py) : true;
      this.canvas().nativeElement.style.cursor = hover ? cursor : 'default';
      return;
    }
    if (drag.kind === 'item') {
      const to = { x: snap(x + drag.dx), y: snap(y + drag.dy) };
      drag.moved ||= to.x !== drag.x0 || to.y !== drag.y0;
      this.moveItem.emit({ id: drag.id, ...to });
      return;
    }
    if (drag.kind === 'opening') {
      const opening = this.openings()[drag.index];
      if (!opening) return;
      const moved = dragOpening(this.geometry().walls, opening, x, y, step, drag.grab);
      this.changeOpening.emit({ index: drag.index, opening: moved });
      return;
    }
    const o = drag.orig;
    const r = { ...o };
    const dx = x - drag.sx;
    const dy = y - drag.sy;
    if (drag.edge === 'move') {
      r.x = snap(o.x + dx);
      r.y = snap(o.y + dy);
    } else if (drag.edge === 'l') {
      r.x = Math.min(snap(o.x + dx), o.x + o.w - MIN_RECT);
      r.w = o.x + o.w - r.x;
    } else if (drag.edge === 'r') {
      r.w = Math.max(MIN_RECT, snap(o.x + o.w + dx) - o.x);
    } else if (drag.edge === 't') {
      r.y = Math.min(snap(o.y + dy), o.y + o.d - MIN_RECT);
      r.d = o.y + o.d - r.y;
    } else {
      r.d = Math.max(MIN_RECT, snap(o.y + o.d + dy) - o.y);
    }
    this.changeRect.emit({ index: drag.index, rect: r });
  }

  private up(): void {
    const drag = this.drag;
    this.drag = null;
    if (drag?.kind === 'item') {
      if (drag.moved) this.dropItem.emit(drag.id);
    } else if (drag) this.draw();
  }
}

import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { Icon, downloadBlob, httpErrorMessage, httpStatus } from '@shared';

import { AddPiece, NewPiece } from '../rooms/add-piece';
import { NEW_ROOM, PIECE_COLORS, oneBox } from '../rooms/defaults';
import { CataloguePicker } from '../rooms/catalogue-picker';
import {
  bounds,
  collisions,
  moveTo,
  nextItemId,
  offFloor,
  pieceSize,
  restingHeight,
  roomGeometry,
} from '../rooms/geometry';
import {
  Box,
  Furniture,
  Item,
  Layout,
  Opening,
  Rect,
  RoomDetail,
  RoomSummary,
  Rotation,
} from '../rooms/model';
import { blockingDoors, followRect, newOpening, putOnWall, wallOf } from '../rooms/openings';
import { OpeningsEditor } from '../rooms/openings-editor';
import { PlanMode, RoomPlan } from '../rooms/plan';
import { exportRoom, parseRoomFile } from '../rooms/room-file';
import { RoomsApi } from '../rooms/rooms-api';
import { Saver } from '../rooms/saver';
import { RoomScene } from '../rooms/scene';
import { FileButton } from '../ui/files';

const MIN_RECT = 20;
const ROTATIONS: Rotation[] = [0, 90, 180, 270];
type Confirm = 'room' | 'layout' | null;

/** `/rooms?room=<id>`: the room planner (features.md "Tools", `/rooms`). */
@Component({
  selector: 'ab-rooms',
  imports: [
    AddPiece,
    CataloguePicker,
    FileButton,
    Icon,
    OpeningsEditor,
    RoomPlan,
    RoomScene,
    RouterLink,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './rooms.html',
  host: { '(document:keydown)': 'key($event)' },
})
export class Rooms {
  private readonly api = inject(RoomsApi);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  /** The open room, from the URL (`?room=<id>`). */
  readonly room = input<string>();

  protected readonly rotations = ROTATIONS;
  protected readonly rectFields: (keyof Rect)[] = ['x', 'y', 'w', 'd'];
  protected readonly sizeFields = ['w', 'd', 'h'] as const;
  protected readonly sizeLabels = { w: 'width', d: 'depth', h: 'pieceHeight' } as const;
  protected readonly placeFields = ['x', 'y', 'z'] as const;
  protected readonly saver = new Saver();

  protected readonly loaded = signal(false);
  protected readonly rooms = signal<RoomSummary[]>([]);
  /** The user's catalogue; null until it is loaded. */
  protected readonly furniture = signal<Furniture[] | null>(null);
  protected readonly current = signal<RoomDetail | null>(null);
  private readonly layoutId = signal<number | null>(null);
  protected readonly mode = signal<PlanMode>('items');
  protected readonly selectedId = signal<number | null>(null);
  protected readonly selectedRect = signal(0);
  protected readonly selectedOpening = signal<number | null>(null);
  protected readonly confirming = signal<Confirm>(null);
  /** A message to show above the page (already translated or from the server). */
  protected readonly error = signal<string | null>(null);

  private readonly scene = viewChild(RoomScene);

  protected readonly layout = computed<Layout | null>(() => {
    const room = this.current();
    if (!room) return null;
    return room.layouts.find((l) => l.id === this.layoutId()) ?? room.layouts[0] ?? null;
  });
  protected readonly rects = computed(() => this.current()?.rects ?? []);
  protected readonly openings = computed(() => this.current()?.openings ?? []);
  protected readonly items = computed(() => this.layout()?.items ?? []);
  protected readonly geometry = computed(() => roomGeometry(this.rects()));
  protected readonly collisions = computed(() => collisions(this.items()));
  protected readonly offFloor = computed(() => offFloor(this.rects(), this.items()));
  /** Pieces in the way of a door. */
  protected readonly blocking = computed(() =>
    blockingDoors(
      this.geometry().walls,
      this.openings(),
      this.items(),
      this.current()?.height ?? 0,
    ),
  );
  /** What the views flag in orange. */
  protected readonly warned = computed(() => new Set([...this.offFloor(), ...this.blocking()]));
  protected readonly selected = computed(
    () => this.items().find((i) => i.id === this.selectedId()) ?? null,
  );
  protected readonly selectedSize = computed(() => {
    const item = this.selected();
    return item ? pieceSize(item.boxes) : null;
  });
  protected readonly stats = computed(() => {
    const floor = this.geometry().area / 1e4;
    const b = this.geometry().bbox;
    const used = this.items()
      .filter((i) => i.z < 1)
      .reduce((sum, i) => {
        const f = bounds(i);
        return sum + ((f.x1 - f.x0) * (f.y1 - f.y0)) / 1e4;
      }, 0);
    return {
      floor: floor.toFixed(2),
      width: Math.round(b.x1 - b.x0),
      depth: Math.round(b.y1 - b.y0),
      used: used.toFixed(2),
      percent: floor ? Math.round((used / floor) * 100) : 0,
      colliding: this.collisions().size,
      off: this.offFloor().size,
      blocking: this.blocking().size,
      offWall: this.openings().filter((o) => !wallOf(this.geometry().walls, o)).length,
    };
  });

  constructor() {
    this.api
      .rooms()
      .then((rooms) => {
        this.rooms.set(rooms);
        this.loaded.set(true);
      })
      .catch((e) => this.fail(e, 'load'));
    this.api
      .furniture()
      .then((pieces) => this.furniture.set(pieces))
      .catch((e) => this.fail(e, 'furniture'));

    // Open the room in the URL; with none (or one not in the list, e.g. just
    // deleted), the last one changed.
    effect(() => {
      const id = Number(this.room());
      const rooms = this.rooms();
      if (!this.loaded()) return;
      untracked(() => {
        if (!rooms.some((r) => r.id === id)) {
          if (rooms.length) this.show(rooms[0].id, true);
          return;
        }
        if (this.current()?.id !== id) this.open(id);
      });
    });
    inject(DestroyRef).onDestroy(() => this.saver.flush());
  }

  /** Shows why something failed: the server's reason for a refusal (409, 422),
   * otherwise `rooms.error.<key>`. */
  private fail(e: unknown, key = 'save'): void {
    const status = httpStatus(e);
    this.error.set(
      status === 409 || status === 422
        ? httpErrorMessage(e)
        : this.translate.instant(`rooms.error.${key}`),
    );
  }

  private async open(id: number): Promise<void> {
    await this.saver.flush();
    try {
      const room = await this.api.room(id);
      this.current.set(room);
      this.layoutId.set(room.layouts[0]?.id ?? null);
      this.selectedId.set(null);
      this.selectedRect.set(0);
      this.selectedOpening.set(null);
      this.confirming.set(null);
      this.error.set(null);
    } catch (e) {
      this.fail(e, httpStatus(e) === 404 ? 'gone' : 'load');
      this.current.set(null);
    }
  }

  // ── rooms ─────────────────────────────────────────────────────────────────

  /** Puts a room in the URL, which opens it. */
  protected show(id: number | string, replaceUrl = false): void {
    this.router.navigate(['/rooms'], { queryParams: { room: id }, replaceUrl });
  }

  private added(room: RoomDetail): void {
    this.rooms.update((list) => [room, ...list]);
    this.current.set(room);
    this.layoutId.set(room.layouts[0]?.id ?? null);
    this.selectedId.set(null);
    this.selectedOpening.set(null);
    this.show(room.id);
  }

  protected async newRoom(): Promise<void> {
    await this.saver.flush();
    const name = this.translate.instant('rooms.newRoomName', { n: this.rooms().length + 1 });
    try {
      const layout = this.translate.instant('rooms.layoutName', { n: 1 });
      this.added(
        await this.api.createRoom({ name, ...NEW_ROOM, layouts: [{ name: layout, items: [] }] }),
      );
    } catch (e) {
      this.fail(e);
    }
  }

  protected async duplicateRoom(): Promise<void> {
    const room = this.current();
    if (!room) return;
    await this.saver.flush();
    try {
      this.added(await this.api.duplicateRoom(room.id));
    } catch (e) {
      this.fail(e);
    }
  }

  protected async deleteRoom(): Promise<void> {
    const room = this.current();
    if (!room) return;
    this.confirming.set(null);
    this.saver.cancel();
    try {
      await this.api.deleteRoom(room.id);
      const rest = this.rooms().filter((r) => r.id !== room.id);
      this.current.set(null);
      this.rooms.set(rest);
      if (rest.length) this.show(rest[0].id, true);
      else this.router.navigate(['/rooms'], { replaceUrl: true });
    } catch (e) {
      this.fail(e);
    }
  }

  protected exportRoom(): void {
    const room = this.current();
    if (!room) return;
    const file = new Blob([exportRoom(room)], { type: 'application/json' });
    const name = room.name.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-|-$/g, '') || 'room';
    downloadBlob(file, `${name}.json`);
  }

  protected async importRoom(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const parsed = parseRoomFile(await file.text(), {
      room: file.name.replace(/\.json$/i, ''),
      layout: this.translate.instant('rooms.layoutName', { n: 1 }),
    });
    if (!parsed) {
      this.error.set(this.translate.instant('rooms.error.notRoom'));
      return;
    }
    await this.saver.flush();
    try {
      this.added(await this.api.createRoom(parsed));
    } catch (e) {
      this.fail(e);
    }
  }

  /** Changes the open room and saves it a moment later. */
  private changeRoom(
    change: Partial<Pick<RoomDetail, 'name' | 'height' | 'rects' | 'openings'>>,
  ): void {
    const room = this.current();
    if (!room) return;
    this.current.set({ ...room, ...change });
    if (change.name !== undefined) {
      this.rooms.update((list) =>
        list.map((r) => (r.id === room.id ? { ...r, name: change.name! } : r)),
      );
    }
    this.saver.schedule(`room-${room.id}`, () => {
      const now = this.current();
      if (now?.id !== room.id) return Promise.resolve();
      const { name, height, rects, openings } = now;
      return this.api.updateRoom(room.id, { name, height, rects, openings });
    });
  }

  protected rename(value: string): void {
    const name = value.trim();
    if (name && name.length <= 100) this.changeRoom({ name });
  }

  protected setHeight(field: HTMLInputElement): void {
    const height = Number(field.value);
    const top = Math.max(
      0,
      ...this.openings().map((o) => (o.kind === 'window' ? o.sill + o.h : 0)),
    );
    if (height >= 50 && height <= 1000 && height >= top) {
      this.changeRoom({ height });
      return;
    }
    field.value = String(this.current()?.height);
    if (height >= 50 && height < top) {
      this.error.set(this.translate.instant('rooms.error.windowTop', { top }));
    }
  }

  /** Frames the whole room again in the 3D view. */
  protected frame(): void {
    this.scene()?.frame();
  }

  // ── room shape ────────────────────────────────────────────────────────────

  protected setMode(mode: PlanMode): void {
    this.mode.set(mode);
  }

  protected selectRect(index: number): void {
    this.selectedRect.set(index);
    this.selectedOpening.set(null);
  }

  protected changeRect(index: number, rect: Rect): void {
    this.changeRoom({
      rects: this.rects().map((r, i) => (i === index ? rect : r)),
      openings: followRect(this.openings(), this.rects()[index], rect),
    });
  }

  protected setRectField(index: number, field: keyof Rect, value: string): void {
    const v = Number(value);
    if (!Number.isFinite(v)) return;
    if ((field === 'w' || field === 'd') && v < MIN_RECT) return;
    this.changeRect(index, { ...this.rects()[index], [field]: v });
  }

  protected addRect(): void {
    const b = this.geometry().bbox;
    this.changeRoom({ rects: [...this.rects(), { x: b.x1, y: b.y0, w: 150, d: 150 }] });
    this.selectRect(this.rects().length - 1);
    this.mode.set('room');
    this.scene()?.frame();
  }

  protected removeRect(index: number): void {
    if (this.rects().length < 2) return;
    this.changeRoom({ rects: this.rects().filter((_, i) => i !== index) });
    this.selectedRect.set(Math.min(this.selectedRect(), this.rects().length - 1));
  }

  // ── doors and windows ─────────────────────────────────────────────────────

  protected selectOpening(index: number): void {
    this.selectedOpening.set(index);
    this.mode.set('room');
  }

  protected addOpening(kind: Opening['kind']): void {
    const height = this.current()?.height ?? 0;
    const opening = newOpening(kind, this.geometry().walls, this.openings(), height);
    if (!opening) return;
    this.changeRoom({ openings: [...this.openings(), opening] });
    this.selectOpening(this.openings().length - 1);
  }

  protected changeOpening(index: number, opening: Opening): void {
    this.changeRoom({ openings: this.openings().map((o, i) => (i === index ? opening : o)) });
  }

  protected removeOpening(index: number): void {
    this.changeRoom({ openings: this.openings().filter((_, i) => i !== index) });
    this.selectedOpening.set(null);
  }

  /** Arrows move the opening along its wall, Delete removes it. */
  private openingKey(e: KeyboardEvent, index: number, arrow?: [number, number]): boolean {
    const o = this.openings()[index];
    const wall = wallOf(this.geometry().walls, o);
    const by = arrow?.[o.vertical ? 1 : 0];
    if (e.key === 'Delete' || e.key === 'Backspace') this.removeOpening(index);
    else if (by && wall) this.changeOpening(index, putOnWall(o, wall, o.at - wall.a + by));
    else return !!arrow;
    return true;
  }

  // ── layouts ───────────────────────────────────────────────────────────────

  protected showLayout(id: number): void {
    this.layoutId.set(id);
    this.selectedId.set(null);
    this.confirming.set(null);
  }

  private async addLayout(name: string, items: Item[]): Promise<void> {
    const room = this.current();
    if (!room) return;
    await this.saver.flush();
    try {
      const layout = await this.api.createLayout(room.id, { name, items });
      this.current.set({ ...room, layouts: [...room.layouts, layout] });
      this.rooms.update((list) =>
        list.map((r) =>
          r.id === room.id ? { ...r, layouts: [...r.layouts, { id: layout.id, name }] } : r,
        ),
      );
      this.showLayout(layout.id);
    } catch (e) {
      this.fail(e);
    }
  }

  protected newLayout(): void {
    const n = (this.current()?.layouts.length ?? 0) + 1;
    this.addLayout(this.translate.instant('rooms.layoutName', { n }), []);
  }

  protected duplicateLayout(): void {
    const layout = this.layout();
    if (!layout) return;
    const name = this.translate.instant('rooms.copyName', { name: layout.name }).slice(0, 100);
    this.addLayout(name, layout.items);
  }

  protected async deleteLayout(): Promise<void> {
    const room = this.current();
    const layout = this.layout();
    this.confirming.set(null);
    if (!room || !layout || room.layouts.length < 2) return;
    try {
      await this.saver.flush();
      await this.api.deleteLayout(room.id, layout.id);
      const layouts = room.layouts.filter((l) => l.id !== layout.id);
      this.current.set({ ...room, layouts });
      this.showLayout(layouts[0].id);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Changes the open layout and saves it a moment later. */
  private changeLayout(change: Partial<Pick<Layout, 'name' | 'items'>>): void {
    const room = this.current();
    const layout = this.layout();
    if (!room || !layout) return;
    const next = { ...layout, ...change };
    this.current.set({
      ...room,
      layouts: room.layouts.map((l) => (l.id === layout.id ? next : l)),
    });
    this.saver.schedule(`layout-${layout.id}`, () => {
      const now = this.current()?.layouts.find((l) => l.id === layout.id);
      if (!now) return Promise.resolve();
      return this.api.updateLayout(room.id, layout.id, { name: now.name, items: now.items });
    });
  }

  protected renameLayout(value: string): void {
    const name = value.trim();
    if (name && name.length <= 100) this.changeLayout({ name });
  }

  // ── pieces ────────────────────────────────────────────────────────────────

  private setItems(items: Item[]): void {
    this.changeLayout({ items });
  }

  private changeItem(id: number, change: Partial<Item>): void {
    this.setItems(this.items().map((i) => (i.id === id ? { ...i, ...change } : i)));
  }

  protected select(id: number | null): void {
    this.selectedId.set(id);
    if (id !== null) this.mode.set('items');
  }

  /** Places a new one-box piece, in the next colour in turn. */
  protected addPiece({ name, size }: NewPiece): void {
    this.place(name, oneBox(size, PIECE_COLORS[this.items().length % PIECE_COLORS.length]));
  }

  /** Places a copy of a catalogue piece: later edits of it don't change the copy. */
  protected placeFurniture(piece: Furniture): void {
    this.place(piece.name, piece.boxes, piece.id);
  }

  /** Puts a piece in the middle of the largest rectangle and selects it. */
  private place(name: string, boxes: Box[], furnitureId: number | null = null): void {
    const items = this.items();
    const largest = [...this.rects()].sort((a, b) => b.w * b.d - a.w * a.d)[0];
    const item: Item = {
      id: nextItemId(items),
      name,
      x: largest.x + largest.w / 2,
      y: largest.y + largest.d / 2,
      z: 0,
      rot: 0,
      boxes,
      furniture_id: furnitureId,
    };
    this.setItems([...items, item]);
    this.select(item.id);
  }

  protected move(id: number, x: number, y: number): void {
    const item = this.items().find((i) => i.id === id);
    if (item) this.changeItem(id, moveTo(this.rects(), item, x, y));
  }

  /** A piece let go after a drag stands on the floor or on what is under it. */
  protected drop(id: number): void {
    const item = this.items().find((i) => i.id === id);
    if (item) this.changeItem(id, { z: restingHeight(this.items(), item) });
  }

  protected rotate(): void {
    const item = this.selected();
    if (item) this.changeItem(item.id, { rot: ((item.rot + 90) % 360) as Rotation });
  }

  protected remove(): void {
    const id = this.selectedId();
    this.setItems(this.items().filter((i) => i.id !== id));
    this.selectedId.set(null);
  }

  protected duplicate(): void {
    const item = this.selected();
    if (!item) return;
    const copy: Item = { ...item, id: nextItemId(this.items()) };
    this.setItems([
      ...this.items(),
      { ...copy, ...moveTo(this.rects(), copy, item.x + 20, item.y + 20) },
    ]);
    this.select(copy.id);
  }

  protected setName(value: string): void {
    const item = this.selected();
    const name = value.trim();
    if (item && name && name.length <= 100) this.changeItem(item.id, { name });
  }

  protected setPlace(field: 'x' | 'y' | 'z', value: string): void {
    const item = this.selected();
    const v = Number(value);
    if (!item || !Number.isFinite(v) || (field === 'z' && v < 0)) return;
    this.changeItem(item.id, { [field]: v });
  }

  protected setRotation(value: string): void {
    const item = this.selected();
    const rot = Number(value) as Rotation;
    if (item && ROTATIONS.includes(rot)) this.changeItem(item.id, { rot });
  }

  /** Size and colour apply to a one-box piece. */
  protected setBox(field: 'w' | 'd' | 'h' | 'color', value: string): void {
    const item = this.selected();
    if (!item || item.boxes.length !== 1) return;
    const box = item.boxes[0];
    if (field === 'color') {
      this.changeItem(item.id, { boxes: [{ ...box, color: value.toLowerCase() }] });
      return;
    }
    const v = Number(value);
    if (Number.isFinite(v) && v >= 1) this.changeItem(item.id, { boxes: [{ ...box, [field]: v }] });
  }

  // ── keyboard ──────────────────────────────────────────────────────────────

  protected key(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button')) return;
    const step = e.shiftKey ? 10 : 1;
    const arrow = (
      {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      } as Record<string, [number, number]>
    )[e.key] as [number, number] | undefined;
    if (this.mode() === 'room') {
      const opening = this.selectedOpening();
      if (opening !== null && e.key !== 'Escape') {
        if (this.openingKey(e, opening, arrow)) e.preventDefault();
        return;
      }
      const index = this.selectedRect();
      const r = this.rects()[index];
      if (!r) return;
      if (arrow) this.changeRect(index, { ...r, x: r.x + arrow[0], y: r.y + arrow[1] });
      else if (e.key === 'Delete' || e.key === 'Backspace') this.removeRect(index);
      else if (e.key === 'Escape') this.mode.set('items');
      else return;
      e.preventDefault();
      return;
    }
    const item = this.selected();
    if (!item) return;
    if (e.key === 'r' || e.key === 'R') this.rotate();
    else if (e.key === 'Delete' || e.key === 'Backspace') this.remove();
    else if (e.key === 'Escape') this.selectedId.set(null);
    else if (arrow) this.move(item.id, item.x + arrow[0], item.y + arrow[1]);
    else return;
    e.preventDefault();
  }
}

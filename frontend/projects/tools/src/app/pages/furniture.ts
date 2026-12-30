import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { Icon, downloadBlob, httpErrorMessage, httpStatus } from '@shared';

import { NEW_PIECE_SIZE, PIECE_COLORS, oneBox } from '../rooms/defaults';
import { exportFurniture, parseFurnitureFile } from '../rooms/furniture-file';
import { pieceSize, roomGeometry } from '../rooms/geometry';
import { Furniture, Item } from '../rooms/model';
import { PieceForm } from '../rooms/piece-form';
import { jsonName } from '../rooms/room-file';
import { FurnitureInput, RoomsApi } from '../rooms/rooms-api';
import { Saver } from '../rooms/saver';
import { RoomScene } from '../rooms/scene';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { FileButton } from '../ui/files';

/** `/rooms/furniture`: the user's catalogue of furniture built from boxes
 * (features.md "Tools", `/rooms/furniture`). */
@Component({
  selector: 'ab-furniture',
  imports: [ConfirmDialog, FileButton, Icon, PieceForm, RoomScene, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './furniture.html',
})
export class FurnitureCatalogue {
  private readonly api = inject(RoomsApi);
  private readonly translate = inject(TranslateService);

  /** The room to go back to, from the URL (`?room=<id>`). */
  readonly room = input<string>();

  protected readonly saver = new Saver();
  protected readonly loaded = signal(false);
  protected readonly pieces = signal<Furniture[]>([]);
  private readonly openId = signal<number | null>(null);
  protected readonly selectedBox = signal<number | null>(null);
  protected readonly confirming = signal(false);
  /** A message to show above the page (already translated or from the server). */
  protected readonly error = signal<string | null>(null);

  private readonly form = viewChild(PieceForm);
  private readonly scene = viewChild(RoomScene);

  protected readonly rows = computed(() =>
    this.pieces().map((piece) => ({ piece, size: pieceSize(piece.boxes) })),
  );
  protected readonly current = computed(
    () => this.pieces().find((p) => p.id === this.openId()) ?? this.pieces()[0] ?? null,
  );
  protected readonly size = computed(() => pieceSize(this.current()?.boxes ?? []), {
    equal: (a, b) => a.w === b.w && a.d === b.d && a.h === b.h,
  });
  /** The floor under the preview: the piece's footprint and a margin around it. */
  protected readonly floor = computed(() => {
    const { w, d } = this.size();
    const margin = Math.max(10, Math.max(w, d) * 0.15);
    return roomGeometry([{ x: -margin, y: -margin, w: w + 2 * margin, d: d + 2 * margin }]);
  });
  /** The 3D view takes pieces: here each box is one, so it can be picked. */
  protected readonly previewItems = computed<Item[]>(() =>
    (this.current()?.boxes ?? []).map((b, i) => ({
      id: i,
      name: '',
      x: b.x + b.w / 2,
      y: b.y + b.d / 2,
      z: b.z,
      rot: 0,
      boxes: [{ ...b, x: 0, y: 0, z: 0 }],
      furniture_id: null,
    })),
  );

  constructor() {
    this.api
      .furniture()
      .then((pieces) => {
        this.pieces.set(pieces);
        this.loaded.set(true);
      })
      .catch(() => this.error.set(this.translate.instant('rooms.error.furniture')));
  }

  /** Before leaving the page: the room's picker then lists what was just built. */
  async leave(): Promise<boolean> {
    await this.saver.flush();
    return true;
  }

  private fail(e: unknown): void {
    const status = httpStatus(e);
    this.error.set(
      status === 409 || status === 422
        ? httpErrorMessage(e)
        : this.translate.instant('rooms.error.save'),
    );
  }

  protected open(id: number): void {
    this.openId.set(id);
    this.selectedBox.set(null);
  }

  private async create(piece: FurnitureInput): Promise<void> {
    try {
      const added = await this.api.createFurniture(piece);
      this.pieces.update((list) => [...list, added]);
      this.open(added.id);
    } catch (e) {
      this.fail(e);
    }
  }

  protected newPiece(): void {
    const n = this.pieces().length;
    this.create({
      name: this.translate.instant('furniture.newName', { n: n + 1 }),
      boxes: oneBox(NEW_PIECE_SIZE, PIECE_COLORS[n % PIECE_COLORS.length]),
    });
  }

  protected duplicate({ name, boxes }: Furniture): void {
    this.create({
      name: this.translate.instant('rooms.copyName', { name }).slice(0, 100),
      boxes,
    });
  }

  protected exportPiece(piece: Furniture): void {
    this.download([piece], jsonName(piece.name, 'furniture'));
  }

  protected exportAll(): void {
    this.download(this.pieces(), jsonName(this.translate.instant('furniture.title'), 'furniture'));
  }

  private download(pieces: Furniture[], name: string): void {
    downloadBlob(new Blob([exportFurniture(pieces)], { type: 'application/json' }), name);
  }

  /** Adds every piece of the file, or none, and opens the first one added. */
  protected async importFile(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    this.error.set(null);
    const parsed = parseFurnitureFile(await file.text());
    if (!parsed || parsed === 'room') {
      this.error.set(
        this.translate.instant(parsed ? 'furniture.isRoom' : 'furniture.notFurniture'),
      );
      return;
    }
    try {
      const added = await this.api.importFurniture(parsed);
      this.pieces.update((list) => [...list, ...added]);
      this.open(added[0].id);
    } catch (e) {
      this.fail(e);
    }
  }

  protected async confirmed(yes: boolean, { id }: Furniture): Promise<void> {
    this.confirming.set(false);
    if (!yes) return;
    try {
      await this.saver.flush();
      await this.api.deleteFurniture(id);
      this.pieces.update((list) => list.filter((p) => p.id !== id));
      this.selectedBox.set(null);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Changes the open piece and saves it a moment later. */
  protected change(id: number, change: FurnitureInput): void {
    this.pieces.update((list) => list.map((p) => (p.id === id ? { ...p, ...change } : p)));
    this.saver.schedule(`furniture-${id}`, () => {
      const now = this.pieces().find((p) => p.id === id);
      if (!now) return Promise.resolve();
      return this.api.updateFurniture(id, { name: now.name, boxes: now.boxes });
    });
  }

  /** A box clicked in the preview: its fields come into view. */
  protected pickBox(index: number | null): void {
    if (index === null) this.selectedBox.set(null);
    else this.form()?.show(index);
  }

  /** Frames the whole piece again in the preview. */
  protected frame(): void {
    this.scene()?.frame();
  }
}

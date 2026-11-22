import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon } from '@shared';

import { MAX_SEARCH_PAINTS, Mix, closeness, findMixes } from '../paint/mixing';
import { Paint, PaintApi, PaintChange, Recipe, RecipeDrop } from '../paint/paint-api';
import { PhotoSampler } from '../paint/photo';
import { HEX } from '../paint/sample';
import { FileButton, FileDrop } from '../ui/files';
import { Job } from '../ui/job';

const MAX_PAINTS = 12;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

@Component({
  selector: 'ab-paint',
  imports: [FileButton, FileDrop, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './paint.html',
})
export class PaintMixer {
  private readonly api = inject(PaintApi);
  private readonly sampler = inject(PhotoSampler);

  protected readonly maxPaints = MAX_PAINTS;
  protected readonly maxSearch = MAX_SEARCH_PAINTS;
  protected readonly closeness = closeness;

  protected readonly photo = signal<string | null>(null);
  /** Where the target was picked on the photo, in % of its size. */
  protected readonly marker = signal<{ x: number; y: number } | null>(null);
  protected readonly target = signal<string | null>(null);
  protected readonly paints = signal<Paint[]>([]);
  protected readonly recipes = signal<Recipe[]>([]);
  /** An `paint.error.` key. */
  protected readonly error = signal<string | null>(null);
  protected readonly searching = signal(false);
  protected readonly job = new Job();

  /** The results, for the target and paints they were found with. */
  private readonly found = signal<{ key: string; mixes: Mix[] } | null>(null);
  /** The result being named before saving. */
  protected readonly naming = signal<{ mix: Mix; name: string } | null>(null);
  /** The recipe whose delete button asks for confirmation. */
  protected readonly confirming = signal<number | null>(null);

  protected readonly inSearch = computed(() => this.paints().filter((p) => p.in_search));
  private readonly searchKey = computed(
    () => `${this.target()}|${this.inSearch().map((p) => `${p.name}${p.color}`)}`,
  );
  protected readonly mixes = computed(() => {
    const found = this.found();
    return found?.key === this.searchKey() ? found.mixes : null;
  });

  constructor() {
    this.job.run(async () => {
      const [paints, recipes] = await Promise.all([this.api.paints(), this.api.recipes()]);
      this.paints.set(paints);
      this.recipes.set(recipes);
    });
    inject(DestroyRef).onDestroy(() => this.dropPhoto());
  }

  // ── target ─────────────────────────────────────────────────────────────────

  protected open(files: File[]): void {
    const file = files.find((f) => IMAGE_TYPES.includes(f.type));
    this.error.set(file ? null : 'notImage');
    if (!file) return;
    this.dropPhoto();
    this.photo.set(URL.createObjectURL(file));
    this.marker.set(null);
  }

  private dropPhoto(): void {
    const url = this.photo();
    if (url) URL.revokeObjectURL(url);
  }

  protected pick(event: MouseEvent): void {
    const image = event.currentTarget as HTMLImageElement;
    const box = image.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const fx = (event.clientX - box.left) / box.width;
    const fy = (event.clientY - box.top) / box.height;
    const color = this.sampler.sample(image, fx * image.naturalWidth, fy * image.naturalHeight);
    if (!color) return;
    this.target.set(color);
    this.marker.set({ x: fx * 100, y: fy * 100 });
  }

  protected setTarget(value: string): void {
    const hex = value.trim().toLowerCase();
    const full = /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : hex;
    if (!HEX.test(full)) return;
    this.target.set(full);
    this.marker.set(null);
  }

  // ── paints ─────────────────────────────────────────────────────────────────

  private async change(paint: Paint, change: PaintChange): Promise<void> {
    this.error.set(null);
    try {
      const saved = await this.api.updatePaint(paint.id, change);
      this.paints.update((list) => list.map((p) => (p.id === saved.id ? saved : p)));
    } catch (e) {
      this.fail(e);
      // Put the field back to what is saved.
      this.paints.update((list) => list.map((p) => (p.id === paint.id ? { ...paint } : p)));
    }
  }

  protected rename(paint: Paint, value: string): void {
    const name = value.trim();
    if (name === paint.name) return;
    if (!name || name.length > 40) {
      this.error.set('name');
      this.paints.update((list) => list.map((p) => (p.id === paint.id ? { ...paint } : p)));
      return;
    }
    this.change(paint, { name });
  }

  protected recolor(paint: Paint, color: string): void {
    if (color.toLowerCase() !== paint.color) this.change(paint, { color });
  }

  protected toggle(paint: Paint, field: HTMLInputElement): void {
    if (field.checked && this.inSearch().length >= MAX_SEARCH_PAINTS) {
      field.checked = false;
      this.error.set('tooManyInSearch');
      return;
    }
    this.change(paint, { in_search: field.checked });
  }

  protected async addPaint(): Promise<void> {
    this.error.set(null);
    const taken = new Set(this.paints().map((p) => p.name.toLowerCase()));
    let n = this.paints().length + 1;
    while (taken.has(`paint ${n}`)) n++;
    try {
      const paint = await this.api.addPaint({ name: `Paint ${n}`, color: '#808080' });
      this.paints.update((list) => [...list, paint]);
    } catch (e) {
      this.fail(e);
    }
  }

  protected async removePaint(paint: Paint): Promise<void> {
    this.error.set(null);
    try {
      await this.api.deletePaint(paint.id);
      this.paints.update((list) => list.filter((p) => p.id !== paint.id));
    } catch (e) {
      this.fail(e);
    }
  }

  // ── search ─────────────────────────────────────────────────────────────────

  protected search(): void {
    const target = this.target();
    const paints = this.inSearch();
    if (!target || !paints.length || this.searching()) return;
    const key = this.searchKey();
    this.searching.set(true);
    this.naming.set(null);
    // Let the spinner show before the (synchronous) search blocks the page.
    setTimeout(() => {
      try {
        this.found.set({ key, mixes: findMixes(target, paints) });
      } finally {
        this.searching.set(false);
      }
    }, 20);
  }

  // ── recipes ────────────────────────────────────────────────────────────────

  protected startSave(mix: Mix): void {
    this.naming.set({ mix, name: this.target() ?? mix.color });
  }

  protected async save(): Promise<void> {
    const naming = this.naming();
    const target = this.target();
    const name = naming?.name.trim();
    if (!naming || !target || !name) return;
    this.error.set(null);
    try {
      const recipe = await this.api.saveRecipe({
        name: name.slice(0, 100),
        target,
        result: naming.mix.color,
        distance: naming.mix.distance,
        drops: naming.mix.drops.map((d) => ({
          name: d.paint.name,
          color: d.paint.color,
          drops: d.drops,
        })),
      });
      this.recipes.update((list) => [recipe, ...list]);
      this.naming.set(null);
    } catch (e) {
      this.fail(e);
    }
  }

  protected setName(name: string): void {
    this.naming.update((n) => (n ? { ...n, name } : n));
  }

  protected async removeRecipe(recipe: Recipe): Promise<void> {
    this.error.set(null);
    this.confirming.set(null);
    try {
      await this.api.deleteRecipe(recipe.id);
      this.recipes.update((list) => list.filter((r) => r.id !== recipe.id));
    } catch (e) {
      this.fail(e);
    }
  }

  protected useRecipe(recipe: Recipe): void {
    this.target.set(recipe.target);
    this.marker.set(null);
  }

  protected dropsText(drops: { drops: number; name: string }[]): string {
    return drops.map((d) => `${d.drops} × ${d.name}`).join(' · ');
  }

  protected mixDrops(mix: Mix): RecipeDrop[] {
    return mix.drops.map((d) => ({ name: d.paint.name, color: d.paint.color, drops: d.drops }));
  }

  private fail(error: unknown): void {
    console.error(error);
    this.error.set(
      error instanceof HttpErrorResponse && error.status === 409 ? 'nameTaken' : 'failed',
    );
  }
}

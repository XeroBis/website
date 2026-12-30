import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';

import { Icon, downloadBlob } from '@shared';

import { PageEditor } from '../editor/page-editor';
import { EditorPage, PdfDocument, isTurned } from '../editor/pdf-document';
import { StampImages } from '../editor/stamp-images';
import { baseName, blobOf, isPdf, withExtension, zip } from '../pdf/files';
import { assemble, assembleEach } from '../pdf/ops';
import { PageRange, formatRanges, parseRanges, toRanges } from '../pdf/ranges';
import { Skipped } from '../pdf/sources';
import { FileButton, FileDrop, SkippedNotice } from '../ui/files';
import { Job } from '../ui/job';
import { PageThumb } from '../ui/page-thumb';
import { PluralPipe } from '../ui/plural';

type Mode = 'one' | 'perRange';

const label = ([from, to]: PageRange) => (from === to ? `${from}` : `${from}-${to}`);

/**
 * The PDF editor: the grid of every page (add, reorder, turn, delete, select),
 * or one page drawn large to place images on it (`?page=`, so the browser's
 * back button returns to the grid instead of leaving and losing the work).
 */
@Component({
  selector: 'ab-pdf-editor',
  imports: [
    CdkDrag,
    CdkDropList,
    FileButton,
    FileDrop,
    Icon,
    PageEditor,
    PageThumb,
    PluralPipe,
    SkippedNotice,
    TranslatePipe,
  ],
  providers: [PdfDocument, StampImages],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pdf-editor.html',
})
export class PdfEditor {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly doc = inject(PdfDocument);

  protected readonly skipped = signal<Skipped[]>([]);
  protected readonly job = new Job();

  protected readonly rotated = computed(() => this.doc.kept().filter(isTurned).length);
  protected readonly removed = computed(() => this.doc.pages().length - this.doc.kept().length);

  /** What the output's name starts with. */
  private readonly base = computed(() => {
    const files = this.doc.files();
    return files.length === 1 ? baseName(files[0].name) : 'merged';
  });
  /** The file name as typed; until then it follows the files. */
  private readonly typedName = signal<string | null>(null);
  protected readonly name = computed(
    () =>
      this.typedName() ??
      (this.doc.files().length === 1 ? `${this.base()}-edited.pdf` : 'merged.pdf'),
  );

  // Files.

  /** PDFs add their pages; with pages there, images join the ones to place. */
  protected async add(files: File[]): Promise<void> {
    const pdfs = files.filter(isPdf);
    const others = files.filter((f) => !isPdf(f));
    const skipped = await this.doc.add(pdfs);
    if (this.doc.kept().length) {
      const notImages = await this.doc.images.add(others);
      skipped.push(...notImages);
      if (notImages.length < others.length && !this.current()) this.openFirst();
    } else {
      skipped.push(...others.map((f): Skipped => ({ name: f.name, reason: 'notPdf' })));
    }
    this.skipped.set(skipped);
  }

  protected rename(event: Event): void {
    this.typedName.set((event.target as HTMLInputElement).value);
  }

  // The page drawn large.

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  /** Pages opened since this page loaded: a reloaded URL names a page that is gone. */
  private readonly opened = new Set<string>();
  protected readonly current = computed(() => {
    const key = this.query().get('page');
    if (!key || !this.opened.has(key)) return null;
    return this.doc.kept().find((p) => p.key === key) ?? null;
  });

  protected open(page: EditorPage, replaceUrl = false): void {
    this.opened.add(page.key);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: page.key },
      replaceUrl,
    });
  }

  /** Opens the first selected page, or the first one. */
  protected openFirst(): void {
    const page = this.selection()[0] ?? this.doc.kept()[0];
    if (page) this.open(page);
  }

  protected async close(page: EditorPage): Promise<void> {
    await this.router.navigate([], { relativeTo: this.route, replaceUrl: true });
    // Back where the user was: the grid scrolls to the page.
    afterNextRender(
      () =>
        this.host.nativeElement.querySelector<HTMLElement>(`[data-open="${page.key}"]`)?.focus(),
      { injector: this.injector },
    );
  }

  // Selection, by position in the grid (1-based).

  /** The ranges field: the selection's source of truth. */
  protected readonly text = signal('');
  protected readonly parsed = computed(() => parseRanges(this.text(), this.doc.pages().length));
  protected readonly selected = computed(() => new Set(this.parsed().pages));
  /** The selected pages, without the deleted ones. */
  protected readonly selection = computed(() => this.pagesAt(this.parsed().pages));
  protected readonly selectedKeys = computed(() => new Set(this.selection().map((p) => p.key)));
  protected readonly mode = signal<Mode>('one');
  protected readonly modes: Mode[] = ['one', 'perRange'];
  /** Each range once (so the zip never has two files of the same name), if it has pages left. */
  protected readonly parts = computed(() => {
    const parts = new Map<string, EditorPage[]>();
    for (const range of this.parsed().ranges) {
      const [from, to] = range;
      const pages = this.pagesAt(Array.from({ length: to - from + 1 }, (_, i) => from + i));
      if (pages.length) parts.set(label(range), pages);
    }
    return [...parts];
  });

  private pagesAt(positions: readonly number[]): EditorPage[] {
    const pages = this.doc.pages();
    return positions.map((n) => pages[n - 1]).filter((p) => !p.deleted);
  }

  protected toggle(position: number): void {
    const positions = new Set(this.selected());
    if (!positions.delete(position)) positions.add(position);
    this.select(positions);
  }

  private select(positions: Iterable<number>): void {
    this.text.set(formatRanges(toRanges(positions)));
  }

  protected selectAll(): void {
    this.select(this.doc.pages().flatMap((p, i) => (p.deleted ? [] : [i + 1])));
  }

  /** Runs `change`, which moves pages; the same pages stay selected. */
  private keepSelection(change: () => void): void {
    if (!this.text()) return change();
    const keys = this.selectedKeys();
    change();
    this.select(this.doc.pages().flatMap((p, i) => (keys.has(p.key) ? [i + 1] : [])));
  }

  protected dropFile(event: CdkDragDrop<unknown>): void {
    this.keepSelection(() => this.doc.moveFile(event.previousIndex, event.currentIndex));
  }

  protected dropPage(event: CdkDragDrop<unknown>): void {
    this.keepSelection(() => this.doc.movePage(event.previousIndex, event.currentIndex));
  }

  protected removeFile(file: EditorPage['file']): void {
    this.keepSelection(() => this.doc.removeFile(file));
  }

  protected reset(): void {
    this.keepSelection(() => this.doc.resetPages());
  }

  protected turn(page: EditorPage, by: number): void {
    this.doc.turn(new Set([page.key]), by);
  }

  protected setDeleted(page: EditorPage, deleted: boolean): void {
    this.doc.setDeleted(new Set([page.key]), deleted);
  }

  protected deleteSelection(): void {
    this.doc.setDeleted(this.selectedKeys(), true);
    this.text.set('');
  }

  // Saving.

  protected save(): Promise<void> {
    return this.job.run(async () => {
      const { doc } = this;
      const bytes = await assemble(doc.sources(), doc.picks(doc.kept()), doc.imageInputs());
      downloadBlob(blobOf(bytes, 'application/pdf'), withExtension(this.name(), 'pdf'));
    });
  }

  protected saveSelection(): Promise<void> {
    return this.job.run(async () => {
      const { doc } = this;
      const base = this.base();
      const parts: [string, EditorPage[]][] =
        this.mode() === 'one' ? [['pages', this.selection()]] : this.parts();
      const pdfs = await assembleEach(
        doc.sources(),
        parts.map(([, pages]) => doc.picks(pages)),
        doc.imageInputs(),
      );
      if (pdfs.length === 1) {
        return downloadBlob(blobOf(pdfs[0], 'application/pdf'), `${base}-${parts[0][0]}.pdf`);
      }
      const files = Object.fromEntries(pdfs.map((pdf, i) => [`${base}-${parts[i][0]}.pdf`, pdf]));
      downloadBlob(blobOf(zip(files), 'application/zip'), `${base}-split.zip`);
    });
  }
}

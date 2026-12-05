import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription } from 'rxjs';

import { Icon, LanguageService } from '@shared';

import { formatAge, fileIcon, formatSize, isLong, linkify } from '../transfer/format';
import {
  MAX_FILE,
  MAX_TEXT,
  TransferApi,
  TransferFile,
  TransferItem,
} from '../transfer/transfer-api';
import { FileButton, FileDrop } from '../ui/files';

/** A file being sent, or that failed (`error` is a `transfer.error.` key). */
interface Upload {
  key: number;
  file: File;
  state: 'waiting' | 'uploading' | 'failed';
  loaded: number;
  error?: string;
  /** False when sending it again can't help (empty, too big). */
  retryable?: boolean;
  sub?: Subscription;
}

@Component({
  selector: 'ab-transfer',
  imports: [FileButton, FileDrop, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transfer.html',
  host: { '(window:beforeunload)': 'beforeUnload($event)' },
})
export class Transfer {
  private readonly api = inject(TransferApi);
  private readonly language = inject(LanguageService);

  protected readonly maxText = MAX_TEXT;
  protected readonly fileIcon = fileIcon;
  protected readonly linkify = linkify;
  protected readonly isLong = isLong;

  protected readonly items = signal<TransferItem[]>([]);
  protected readonly used = signal(0);
  protected readonly quota = signal(0);
  protected readonly loaded = signal(false);
  protected readonly loading = signal(false);
  /** A `transfer.error.` key for the page's notice. */
  protected readonly error = signal<string | null>(null);
  /** When the ages were last computed. */
  private readonly now = signal(Date.now());

  protected readonly text = signal('');
  protected readonly sending = signal(false);
  protected readonly canSend = computed(
    () => !!this.text().trim() && this.text().length <= MAX_TEXT && !this.sending(),
  );

  protected readonly uploads = signal<Upload[]>([]);
  private nextKey = 1;

  /** `file-3` / `snippet-7`: the row whose delete asks for confirmation. */
  protected readonly confirming = signal<string | null>(null);
  protected readonly expanded = signal<ReadonlySet<number>>(new Set());
  protected readonly copied = signal<number | null>(null);
  private copiedTimer?: ReturnType<typeof setTimeout>;

  protected readonly usedPercent = computed(() =>
    this.quota() ? Math.min(100, (this.used() / this.quota()) * 100) : 0,
  );

  constructor() {
    this.refresh();
    // Back on the page (another app, another tab): what the other device sent.
    const onVisible = () => {
      if (document.visibilityState === 'visible') this.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(this.copiedTimer);
      for (const u of this.uploads()) u.sub?.unsubscribe();
    });
  }

  // ── list ───────────────────────────────────────────────────────────────────

  protected async refresh(): Promise<boolean> {
    if (this.loading()) return false;
    this.loading.set(true);
    try {
      const list = await this.api.list();
      this.items.set(list.items);
      this.used.set(list.used);
      this.quota.set(list.quota);
      this.now.set(Date.now());
      this.loaded.set(true);
      if (this.error() === 'load') this.error.set(null);
      return true;
    } catch (e) {
      console.error(e);
      this.error.set('load');
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  protected size(bytes: number): string {
    return formatSize(bytes, this.language.current());
  }

  protected age(item: TransferItem): string {
    return formatAge(item.created_at, this.now(), this.language.current());
  }

  protected rowKey(item: TransferItem): string {
    return `${item.kind}-${item.id}`;
  }

  // ── texts ──────────────────────────────────────────────────────────────────

  protected async send(): Promise<void> {
    if (!this.canSend()) return;
    this.sending.set(true);
    this.error.set(null);
    try {
      const snippet = await this.api.addSnippet(this.text());
      this.items.update((list) => [snippet, ...list]);
      this.now.set(Date.now());
      this.text.set('');
    } catch (e) {
      console.error(e);
      this.error.set('failed');
    } finally {
      this.sending.set(false);
    }
  }

  protected async copy(id: number, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      console.error(e);
      this.error.set('copy');
      return;
    }
    this.copied.set(id);
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(null), 2000);
  }

  protected toggleExpanded(id: number): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  // ── files ──────────────────────────────────────────────────────────────────

  protected add(files: File[]): void {
    this.error.set(null);
    const added = files.map((file): Upload => {
      const upload: Upload = { key: this.nextKey++, file, state: 'waiting', loaded: 0 };
      if (!file.size) return { ...upload, state: 'failed', error: 'empty', retryable: false };
      if (file.size > MAX_FILE)
        return { ...upload, state: 'failed', error: 'tooBig', retryable: false };
      return upload;
    });
    this.uploads.update((list) => [...list, ...added]);
    this.pump();
  }

  private patch(key: number, change: Partial<Upload>): void {
    this.uploads.update((list) => list.map((u) => (u.key === key ? { ...u, ...change } : u)));
  }

  /** Starts the next waiting upload, one at a time. */
  private pump(): void {
    const list = this.uploads();
    if (list.some((u) => u.state === 'uploading')) return;
    const next = list.find((u) => u.state === 'waiting');
    if (!next) return;
    const sub = this.api.upload(next.file).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress) {
          this.patch(next.key, { loaded: event.loaded });
        } else if (event.type === HttpEventType.Response && event.body) {
          this.done(next.key, event.body);
        }
      },
      error: (e: unknown) => {
        console.error(e);
        const status = e instanceof HttpErrorResponse ? e.status : 0;
        const error = status === 413 ? 'tooBig' : status === 409 ? 'quota' : 'upload';
        this.patch(next.key, {
          state: 'failed',
          error,
          retryable: status !== 413,
          sub: undefined,
        });
        this.pump();
      },
    });
    this.patch(next.key, { state: 'uploading', loaded: 0, error: undefined, sub });
  }

  private done(key: number, file: TransferFile): void {
    this.uploads.update((list) => list.filter((u) => u.key !== key));
    this.items.update((list) => [file, ...list]);
    this.used.update((used) => used + file.size);
    this.now.set(Date.now());
    this.pump();
  }

  /** Cancels a waiting or running upload, or dismisses a failed one. */
  protected drop(upload: Upload): void {
    upload.sub?.unsubscribe();
    this.uploads.update((list) => list.filter((u) => u.key !== upload.key));
    this.pump();
  }

  protected retry(upload: Upload): void {
    this.patch(upload.key, { state: 'waiting', error: undefined, loaded: 0 });
    this.pump();
  }

  protected percent(upload: Upload): number {
    return upload.file.size ? Math.round((upload.loaded / upload.file.size) * 100) : 0;
  }

  /**
   * The list is reloaded first: it refreshes an expired session (a plain
   * link can't), and drops a file deleted from the other device meanwhile.
   */
  protected async download(file: TransferFile): Promise<void> {
    if (!(await this.refresh())) return;
    if (!this.items().some((i) => i.kind === 'file' && i.id === file.id)) {
      this.error.set('gone');
      return;
    }
    const a = document.createElement('a');
    a.href = this.api.fileUrl(file.id);
    a.download = file.name;
    a.click();
  }

  // ── delete ─────────────────────────────────────────────────────────────────

  protected async remove(item: TransferItem): Promise<void> {
    this.confirming.set(null);
    this.error.set(null);
    try {
      if (item.kind === 'file') await this.api.deleteFile(item.id);
      else await this.api.deleteSnippet(item.id);
    } catch (e) {
      // Already gone (deleted on the other device): fine, it leaves the list.
      if (!(e instanceof HttpErrorResponse && e.status === 404)) {
        console.error(e);
        this.error.set('failed');
        return;
      }
    }
    this.items.update((list) => list.filter((i) => this.rowKey(i) !== this.rowKey(item)));
    if (item.kind === 'file') this.used.update((used) => Math.max(0, used - item.size));
  }

  protected beforeUnload(event: BeforeUnloadEvent): void {
    if (this.uploads().some((u) => u.state !== 'failed')) event.preventDefault();
  }
}

import { computed, signal } from '@angular/core';

/** Autosave: each key (a room, a layout) is saved a moment after its last change,
 * with whatever its `run` reads then, so a drag saves once at the end, not on every
 * step. `flush()` saves what is waiting at once (before opening another room). */
export class Saver {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly waiting = new Map<string, () => Promise<unknown>>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly running = signal(0);
  private readonly pending = signal(0);
  /** The last save failed; cleared by the next one that works. */
  readonly failed = signal(false);
  readonly state = computed<'saved' | 'saving' | 'error'>(() =>
    this.failed() ? 'error' : this.running() || this.pending() ? 'saving' : 'saved',
  );

  constructor(private readonly delay = 700) {}

  schedule(key: string, run: () => Promise<unknown>): void {
    clearTimeout(this.timers.get(key));
    this.waiting.set(key, run);
    this.timers.set(
      key,
      setTimeout(() => this.start(key), this.delay),
    );
    this.pending.set(this.waiting.size);
  }

  /** Saves everything waiting now; resolves once it is all done, saves already
   * on their way included. */
  async flush(): Promise<void> {
    [...this.waiting.keys()].forEach((key) => this.start(key));
    await Promise.all(this.inFlight);
  }

  /** Forgets what is waiting, without saving it. */
  cancel(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.timers.clear();
    this.waiting.clear();
    this.pending.set(0);
  }

  private start(key: string): void {
    const saving = this.save(key).finally(() => this.inFlight.delete(saving));
    this.inFlight.add(saving);
  }

  private async save(key: string): Promise<void> {
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    const run = this.waiting.get(key);
    this.waiting.delete(key);
    this.pending.set(this.waiting.size);
    if (!run) return;
    this.running.update((n) => n + 1);
    try {
      await run();
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    } finally {
      this.running.update((n) => n - 1);
    }
  }
}

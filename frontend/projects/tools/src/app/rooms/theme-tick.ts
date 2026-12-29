import { DestroyRef, Signal, inject, signal } from '@angular/core';

/** A signal that changes whenever the page's colours may have: the theme switch
 * (`data-theme` on the root) or the system's light/dark setting. Canvas drawings
 * read the CSS colours, so they read this to redraw. Call it in an injection context. */
export function themeTick(): Signal<number> {
  const tick = signal(0);
  const bump = () => tick.update((n) => n + 1);
  const observer = new MutationObserver(bump);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  media?.addEventListener('change', bump);
  inject(DestroyRef).onDestroy(() => {
    observer.disconnect();
    media?.removeEventListener('change', bump);
  });
  return tick;
}

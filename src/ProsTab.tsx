import { useDeferredValue, useEffect, useState, type ComponentProps } from 'react';
import type ProsView from './ProsView';

export class DownloadError extends Error {}

// The pro list carries ~1000 players' data, so it is a chunk of its own instead of part of the first load.
let loaded: typeof ProsView | undefined;
let loading: Promise<void> | undefined;
let shown = false;
let failures = 0;
let failedUrl: string | undefined;

function importPros(): Promise<typeof import('./ProsView')> {
  // Older Chromium (seen in 120) answers every later import of a URL that failed once with the same failure,
  // without a request. A fragment makes it a new module there; the request and the HTTP cache entry stay the same.
  return failedUrl ? import(/* @vite-ignore */ `${failedUrl}#retry${failures}`) : import('./ProsView');
}

/** Fetch the Pros view once. A failed attempt is forgotten, so the next caller tries again. */
function loadPros() {
  return (loading ??= importPros().then(
    (module) => {
      loaded = module.default;
    },
    (cause: unknown) => {
      loading = undefined;
      failures++;
      // Browsers that remember failures name the URL in the message; the others do not need it.
      failedUrl = /https?:[^\s#]+/.exec(String(cause))?.[0];
      throw new DownloadError('View could not be downloaded.', { cause });
    },
  ));
}

/** Fetch it before it is asked for. Failing here is silent: opening the tab tries again and reports it. */
export function warmPros() {
  loadPros().catch(() => {});
}

/**
 * Warm the Pros view once the page has nothing better to do. The window's load event is not enough: it fires
 * before the map image is even requested, and on a slow connection the two would share the line for seconds.
 */
export async function prefetchPros(mapShown: boolean) {
  const connection = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  if (connection?.saveData || connection?.effectiveType?.endsWith('2g')) return;
  if (mapShown)
    await new Promise<void>((done) => {
      new PerformanceObserver((list, observer) => {
        if (!list.getEntries().some((entry) => new URL(entry.name).pathname.startsWith('/maps/'))) return;
        observer.disconnect();
        done();
      }).observe({ type: 'resource', buffered: true });
    });
  if (document.readyState !== 'complete')
    await new Promise((done) => addEventListener('load', done, { once: true }));
  // public/entrance.js keeps the app inert while the intro plays.
  const root = document.getElementById('root')!;
  if (root.inert)
    await new Promise<void>((done) => {
      new MutationObserver((_, observer) => {
        if (root.inert) return;
        observer.disconnect();
        done();
      }).observe(root, { attributeFilter: ['inert'] });
    });
  // Safari has no requestIdleCallback.
  if ('requestIdleCallback' in window) requestIdleCallback(warmPros);
  else setTimeout(warmPros, 500);
}

/**
 * The Pros view, or a loading note until its code is here. Deliberately not lazy() and Suspense: React keeps a
 * Suspense fallback up for 300 ms even when the code arrives at once.
 */
export function ProsTab(props: ComponentProps<typeof ProsView>) {
  // Held in state, so an open tab goes from the note to the view once and is never mounted again.
  const [View, setView] = useState(() => loaded);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (View) return;
    let open = true;
    // A prefetch already on its way may have been lost with the connection; that is no reason to fail this visit.
    const joined = loading !== undefined;
    loadPros()
      .catch((cause) => {
        if (!joined) throw cause;
        return loadPros();
      })
      .then(
        () => open && setView(() => loaded),
        (cause: unknown) => open && setError(cause),
      );
    return () => {
      open = false;
    };
  }, []);
  // Drawing the first page of players takes a slow phone a few hundred milliseconds. The first time, let the tab and
  // the note paint before that starts, so the click is answered at once. Later visits draw directly, which
  // also gives Back a full-height page to restore its scroll position on.
  const ready = useDeferredValue(true, shown);
  useEffect(() => {
    if (View && ready) shown = true;
  }, [View, ready]);
  if (error) throw error;
  if (View && ready) return <View {...props} />;
  return (
    <main className="collection-page" aria-busy="true">
      <p className="section-note">Loading pro crosshairs…</p>
    </main>
  );
}

import { useState } from 'react';
import { migrateSettings, type Settings } from './model';
import { savedDraft } from './startup';
import { read, settingsKey, write } from './storage';

const KEY = 'previous-drafts';
const MAX_KEPT = 5;
const same = (a: Settings, b: Settings) => settingsKey(a) === settingsKey(b);

function storedDrafts(): Settings[] {
  const value = read<unknown>(KEY, []);
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    try {
      return [migrateSettings(item)];
    } catch {
      return [];
    }
  });
}

/**
 * The draft that "Restore previous draft" brings back. A shared link opens over the saved draft and the first
 * edit overwrites it, so that draft is stored separately, newest last, until it is restored or discarded.
 * Without one, it is whatever the last load replaced, for this page only: Undo holds that too.
 */
export function usePreviousDraft(opened: Settings, linked: boolean) {
  /** The saved draft under an opened link, still in its own place because nothing was edited yet. */
  const [covered, setCovered] = useState<Settings | null>(() => {
    if (!linked || read<unknown>('draft', null) === null) return null;
    const draft = savedDraft();
    return same(draft, opened) ? null : draft;
  });
  const [kept, setKept] = useState(storedDrafts);
  const [replaced, setReplaced] = useState<Settings | null>(null);
  const previous = covered ?? kept[kept.length - 1] ?? replaced;
  function store(drafts: Settings[]) {
    write(KEY, drafts);
    setKept(drafts);
  }
  return {
    previous,
    /** Whether it stays across reloads, so it needs a way to be dismissed. */
    lasting: covered !== null || kept.length > 0,
    /** Call before the first edit, which overwrites the saved draft. */
    keep() {
      if (!covered) return;
      // Reread: another tab may have kept or restored drafts since.
      store([...storedDrafts().filter((draft) => !same(draft, covered)), covered].slice(-MAX_KEPT));
      setCovered(null);
    },
    /** Call when loading a crosshair over `settings`. */
    replacing(settings: Settings) {
      if (!covered && !kept.length) setReplaced(settings);
    },
    /** Restored or discarded. */
    drop(settings: Settings) {
      const drafts = storedDrafts();
      const rest = drafts.filter((draft) => !same(draft, settings));
      if (rest.length < drafts.length || kept.length) store(rest);
      setCovered(null);
      setReplaced(null);
    },
  };
}

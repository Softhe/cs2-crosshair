import { useEffect, useState } from 'react';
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
 * When that copy cannot be stored, the draft stays in its own place and edits are not saved over it.
 * Without one, it is whatever the last load replaced, for this page only: Undo holds that too.
 */
export function usePreviousDraft(opened: Settings, linked: boolean) {
  /** The saved draft under an opened link, still in its own place: nothing was edited yet, or it could not be copied. */
  const underLink = () => {
    if (read<unknown>('draft', null) === null) return null;
    const draft = savedDraft();
    return same(draft, opened) ? null : draft;
  };
  const [covered, setCovered] = useState<Settings | null>(() => (linked ? underLink() : null));
  const [kept, setKept] = useState(storedDrafts);
  const [uncopied, setUncopied] = useState(false);
  const [replaced, setReplaced] = useState<Settings | null>(null);
  const covering = covered !== null;
  useEffect(() => {
    if (!covering) return;
    // The draft is still in its own place, where another tab may be working on it: follow it there.
    const changed = (event: StorageEvent) => {
      if (event.key === 'delli.v3.draft') setCovered(underLink());
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [covering]);
  const previous = covered ?? kept[kept.length - 1] ?? replaced;
  return {
    previous,
    /** Whether it stays across reloads, so it needs a way to be dismissed. */
    lasting: covered !== null || kept.length > 0,
    /** An opened link still covers the saved draft. */
    covering,
    /** The covered draft could not be copied, so edits are not being saved. */
    uncopied,
    /** Call before saving over the draft. False when that would lose it: do not save then. */
    keep(): boolean {
      if (!covered) return true;
      // Reread: another tab may have edited the draft, or kept or restored others, since.
      const latest = underLink() ?? covered;
      const drafts = [...storedDrafts().filter((draft) => !same(draft, latest)), latest].slice(-MAX_KEPT);
      // No memory fallback: a copy that is gone after a reload does not make overwriting safe.
      const stored = write(KEY, drafts, false);
      setUncopied(!stored);
      if (!stored) return false;
      setKept(drafts);
      setCovered(null);
      return true;
    },
    /** Call when loading a crosshair over `settings`. */
    replacing(settings: Settings) {
      if (!covered && !kept.length) setReplaced(settings);
    },
    /** Restored or discarded. */
    drop(settings: Settings) {
      const drafts = storedDrafts();
      const rest = drafts.filter((draft) => !same(draft, settings));
      if (rest.length < drafts.length || kept.length) {
        write(KEY, rest);
        setKept(rest);
      }
      setCovered(null);
      setUncopied(false);
      setReplaced(null);
    },
  };
}

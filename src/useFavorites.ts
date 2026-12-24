import { useEffect, useMemo, useRef, useState } from 'react';
import { newId } from './ids';
import type { useLibrarySync } from './library-sync';
import { styles, type Settings } from './model';
import { limitLibrary, settingsKey, type Saved } from './storage';
import type { Notify } from './useToast';

type Sync = ReturnType<typeof useLibrarySync>;

/** Saving crosshairs to the library, recent history, and the Steam sync status shown while saving. */
export function useFavorites({
  s,
  alias,
  aliasError,
  setAlias,
  editingId,
  setEditingId,
  sync,
  notify,
  load,
  openEditor,
}: {
  s: Settings;
  alias: string;
  aliasError: string;
  setAlias: (alias: string) => void;
  /** The favorite that "Update saved crosshair" changes. Kept by the app, because loading and undo release it. */
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  sync: Sync;
  notify: Notify;
  load: (settings: Settings) => void;
  openEditor: () => void;
}) {
  const { library, setLibrary } = sync;
  const [savedName, setSavedName] = useState('My crosshair');
  useEffect(() => {
    if (
      editingId &&
      (sync.user ? sync.status === 'synced' : sync.status === 'local') &&
      !library.some((item) => item.id === editingId && item.favorite)
    ) {
      setEditingId(null);
      notify('This favorite was removed. Save as new to keep your changes.', 'warning');
    }
  }, [editingId, library, sync.status, sync.user]);
  const savedAlias = aliasError ? '' : alias.trim();

  const awaitingSaveSync = useRef(false);
  const rateLimited = !!sync.error?.startsWith('Too many sync attempts');
  useEffect(() => {
    if (!sync.user) awaitingSaveSync.current = false;
    if (!awaitingSaveSync.current || sync.syncing) return;
    if (sync.status === 'synced' || sync.status === 'error') {
      awaitingSaveSync.current = false;
      notify(
        sync.status === 'synced'
          ? sync.conflictCopies.length
            ? 'Crosshair saved and synced. Another device had changed the library too; see Library for the copies kept.'
            : 'Crosshair saved and synced to Steam.'
          : rateLimited
            ? 'Crosshair saved. ' + sync.error
            : 'Crosshair saved on this device. Sync failed. Retry sync in Library.',
        sync.status === 'synced' ? 'success' : 'warning',
      );
    }
  }, [sync.status, sync.syncing, sync.user, sync.error]);
  function notifySaved(text: string) {
    awaitingSaveSync.current = !!sync.user;
    notify(
      sync.user ? text + ' Syncing to Steam…' : text + ' Sign in with Steam to sync across devices.',
      sync.user ? 'info' : 'success',
    );
  }
  const saveSyncLabel = sync.error?.startsWith('Changes could not be saved')
    ? 'Local save failed'
    : sync.user
      ? sync.syncing
        ? 'Saved on this device · Syncing to Steam…'
        : sync.status === 'synced'
          ? 'Saved and synced to Steam'
          : sync.status === 'loading'
            ? 'Loading library…'
            : sync.status === 'error'
              ? rateLimited
                ? 'Saved on this device · Sync resumes automatically'
                : 'Saved on this device · Sync failed. Retry in Library.'
              : 'Saved on this device · Waiting to sync'
      : 'Saved on this device · Sign in with Steam to sync';

  /** Record a crosshair in recent history (or name an existing entry when `favorite`). */
  function remember(
    settings = s,
    name = styles.find(([id]) => id === settings.cl_crosshairstyle)?.[1] ?? 'Crosshair',
    favorite = false,
  ) {
    const entry: Saved = {
      id: newId(),
      name,
      settings: { ...settings },
      alias: savedAlias,
      favorite,
      date: new Date().toISOString(),
    };
    setLibrary((prev) => {
      const same = prev.find((item) => settingsKey(item.settings) === settingsKey(settings));
      if (same?.favorite) return prev;
      if (same)
        return prev.map((item) =>
          item.id === same.id
            ? {
                ...item,
                name: favorite ? name : item.name,
                alias: entry.alias,
                date: entry.date,
                favorite: favorite || item.favorite,
              }
            : item,
        );
      return limitLibrary([entry, ...prev]);
    });
  }

  const bySettings = useMemo(
    () => new Map(library.filter((item) => item.favorite).map((item) => [settingsKey(item.settings), item])),
    [library],
  );
  const currentKey = useMemo(() => settingsKey(s), [s]);
  const currentFavorite = bySettings.get(currentKey);
  const lastMatch = useRef<Saved | undefined>(undefined);
  useEffect(() => {
    const previous = lastMatch.current;
    lastMatch.current = currentFavorite;
    // Losing the editing target alone must not replace a custom name with another match.
    if (previous?.id === currentFavorite?.id && previous?.name === currentFavorite?.name) return;
    if (currentFavorite && (!editingId || editingId === currentFavorite.id))
      setSavedName(currentFavorite.name);
  }, [currentFavorite?.id, currentFavorite?.name, editingId]);
  const editingFavorite = library.find((item) => item.favorite && item.id === editingId);

  function saveFavorite() {
    if (!savedName.trim()) {
      notify('Give your crosshair a name.', 'warning');
      document.getElementById('saved-name')?.focus();
      return;
    }
    if (!currentFavorite && library.filter((item) => item.favorite).length >= 50) {
      notify('Your library has 50 favorites. Remove one before saving another.', 'warning');
      return;
    }
    if (currentFavorite) {
      notify('This crosshair is already saved.', 'warning');
      return;
    }
    const id = addFavorite(s, savedName.trim(), savedAlias);
    if (id) {
      setEditingId(id);
      notifySaved('Crosshair saved.');
    }
  }

  /** Save a crosshair from outside the editor (the pro list) under a name, without loading it. */
  function saveNamed(name: string, settings: Settings) {
    const same = bySettings.get(settingsKey(settings));
    if (same) {
      notify(`This crosshair is already saved as ${same.name}.`, 'warning');
      return;
    }
    if (library.filter((item) => item.favorite).length >= 50) {
      notify('Your library has 50 favorites. Remove one before saving another.', 'warning');
      return;
    }
    if (addFavorite(settings, name, '')) notifySaved(`${name} saved to your library.`);
  }

  /**
   * Add a favorite, replacing a history entry with the same settings. Returns the new id (the caller
   * announces success), or null after telling the user why it failed.
   */
  function addFavorite(settings: Settings, name: string, entryAlias: string) {
    const entry: Saved = {
      id: newId(),
      name,
      settings: { ...settings },
      alias: entryAlias,
      favorite: true,
      date: new Date().toISOString(),
    };
    // Another tab may have saved the same crosshair, or filled the library, since this render. Check the
    // merged library: a 51st favorite would push out the oldest one, and a duplicate would never be removed.
    const key = settingsKey(settings);
    let full = false;
    let duplicate = undefined as Saved | undefined;
    const saved = setLibrary((items) => {
      duplicate = items.find((item) => item.favorite && settingsKey(item.settings) === key);
      full = !duplicate && items.filter((item) => item.favorite).length >= 50;
      if (duplicate || full) return items;
      return limitLibrary([
        entry,
        ...items.filter((item) => item.favorite || settingsKey(item.settings) !== key),
      ]);
    });
    if (duplicate) notify(`This crosshair is already saved as ${duplicate.name}.`, 'warning');
    else if (full) notify('Your library has 50 favorites. Remove one before saving another.', 'warning');
    else if (!saved)
      notify(
        'Crosshair could not be saved on this device. Export a backup or free browser storage.',
        'error',
      );
    else return entry.id;
    return null;
  }

  function updateFavorite() {
    if (!editingFavorite) return;
    // Only the name and settings sync; without a change to them no sync result would follow the notice.
    const syncs =
      editingFavorite.name !== savedName.trim() || settingsKey(editingFavorite.settings) !== settingsKey(s);
    if (!savedName.trim()) {
      notify('Give your crosshair a name.', 'warning');
      return;
    }
    let missing = false,
      duplicate = '';
    const key = settingsKey(s);
    const saved = setLibrary((items) => {
      missing = !items.some((item) => item.favorite && item.id === editingFavorite.id);
      duplicate =
        items.find(
          (item) => item.favorite && item.id !== editingFavorite.id && settingsKey(item.settings) === key,
        )?.name ?? '';
      if (missing || duplicate) return items;
      return items.map((item) =>
        item.id === editingFavorite.id
          ? {
              ...item,
              name: savedName.trim(),
              settings: { ...s },
              alias: savedAlias,
              date: new Date().toISOString(),
            }
          : item,
      );
    });
    if (missing) {
      setEditingId(null);
      notify('This favorite was removed. Save as new to keep your changes.', 'warning');
      return;
    }
    if (duplicate) {
      notify('This crosshair is already saved as ' + duplicate + '.', 'warning');
      return;
    }
    if (saved && sync.user && !syncs) notify('Saved crosshair updated.', 'success');
    else if (saved) notifySaved('Saved crosshair updated.');
    else
      notify('Update could not be saved on this device. Export a backup or free browser storage.', 'error');
  }

  function editSaved(item: Saved) {
    load(item.settings);
    // Synced favorites carry no alias, so loading one must not clear the alias being typed.
    if (item.alias || !sync.user) setAlias(item.alias);
    setSavedName(item.name);
    setEditingId(item.favorite ? item.id : null);
    openEditor();
    notify(item.name + ' loaded.');
  }

  return {
    favoriteCount: library.filter((item) => item.favorite).length,
    savedName,
    setSavedName,
    currentFavorite,
    editingFavorite,
    saveSyncLabel,
    remember,
    saveFavorite,
    saveNamed,
    updateFavorite,
    editSaved,
  };
}

import { useEffect, useState } from 'react';
import type { DamagedQueue, UpdateLibrary } from './library-sync';
import { RecoveryPanels } from './components/RecoveryPanels';
import { Bookmark, Copy, Download, Link, Pencil, Search, Star, Trash2, Upload } from 'lucide-react';
import { useCollectionDetail } from './useCollectionDetail';
import { Preview } from './Preview';
import { SteamMark } from './SteamAccount';
import { encode } from './codec';
import { settingsKey, limitLibrary, type Saved } from './storage';
import type { Notify } from './useToast';

type Props = {
  library: Saved[];
  setLibrary: UpdateLibrary;
  onCompare: (s: Saved['settings']) => void;
  onLoad: (item: Saved) => void;
  onCopy: (text: string, label: string) => void;
  /** Copy a link that carries every setting of one saved crosshair. */
  onCopyLink: (item: Saved) => void;
  /** Download one saved crosshair as a config. */
  onDownload: (item: Saved) => void;
  onBackup: () => void;
  onRestore: () => void;
  notify: Notify;
  /** Names of favorites changed here and on another device at once, both of which were kept. */
  conflictCopies: string[];
  onDismissConflicts: () => void;
  user: { steamId: string } | null;
  status: string;
  syncing: boolean;
  error: string;
  available: boolean;
  hasGuestFavorites: boolean;
  onMerge: () => void;
  damaged: DamagedQueue | null;
  onRecoverQueue: (recover: boolean) => boolean;
  onReplaceGuest: () => boolean;
  onRetry: () => void;
  onSignOut: () => void;
  signIn: string;
};
export function LibraryView(p: Props) {
  const { detailHeading, revealDetail } = useCollectionDetail();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('favorites');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [rename, setRename] = useState('');
  const [removed, setRemoved] = useState<Saved[]>([]);
  useEffect(() => setRemoved([]), [p.user?.steamId]);
  function remove(item: Saved) {
    let deleted: Saved | undefined;
    if (
      p.setLibrary((items) => {
        deleted = items.find((entry) => entry.id === item.id);
        return items.filter((entry) => entry.id !== item.id);
      })
    ) {
      if (deleted) {
        setRemoved((items) => [deleted!, ...items.filter((entry) => entry.id !== item.id)].slice(0, 70));
        p.notify(deleted.name + ' removed. Use Undo to restore it.', 'info');
      }
    } else p.notify('Removal could not be saved on this device.', 'error');
  }
  function undo(item: Saved) {
    let issue = '';
    const saved = p.setLibrary((items) => {
      if (items.some((entry) => entry.id === item.id)) return items;
      if (items.filter((entry) => entry.favorite === item.favorite).length >= (item.favorite ? 50 : 20)) {
        issue = 'This collection is full. Remove an entry before restoring this crosshair.';
        return items;
      }
      return [item, ...items];
    });
    if (issue) {
      p.notify(issue, 'warning');
      return;
    }
    if (!saved) {
      p.notify('The crosshair could not be restored on this device.', 'error');
      return;
    }
    setRemoved((items) => items.filter((entry) => entry.id !== item.id));
    setSelectedId(item.id);
    p.notify('Crosshair restored.', 'success');
  }
  const favorites = p.library.filter((item) => item.favorite);
  const counts = new Map<string, number>();
  for (const item of favorites) {
    const key = settingsKey(item.settings);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicates = [...counts.values()].some((n) => n > 1);
  const visible = p.library.filter(
    (item) =>
      (filter === 'all' ||
        (filter === 'duplicates'
          ? item.favorite && (counts.get(settingsKey(item.settings)) ?? 0) > 1
          : filter === 'favorites'
            ? item.favorite
            : !item.favorite)) &&
      item.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const stored = p.library.find((item) => item.id === selectedId) ?? null;
  const selected = visible.find((item) => item.id === selectedId) ?? stored ?? visible[0];
  const syncLabel = p.damaged
    ? 'Sync paused'
    : p.syncing
      ? 'Syncing your library…'
      : p.error.startsWith('Changes could not be saved')
        ? 'Changes could not be saved'
        : p.status === 'error' && !p.user
          ? 'Local save failed'
          : p.user
            ? p.status === 'synced'
              ? 'Synced'
              : p.status === 'loading'
                ? 'Loading your Steam library…'
                : 'Saved on this device · waiting to sync'
            : 'Saved on this device';
  function finishRename(item: Saved) {
    const name = rename.trim();
    if (!name) {
      p.notify('Give your crosshair a name.', 'warning');
      return;
    }
    if (
      p.setLibrary((items) =>
        items.map((entry) =>
          entry.id === item.id ? { ...entry, name, date: new Date().toISOString() } : entry,
        ),
      )
    )
      setRenaming(null);
    else p.notify('Rename could not be saved on this device.', 'error');
  }
  function toggleFavorite(item: Saved) {
    if (!item.favorite && favorites.length >= 50) {
      p.notify('Favorite limit reached.', 'warning');
      return;
    }
    let full = false,
      duplicate = false,
      before: Saved[] = [];
    // Move the toggled entry to the front so a full 20-entry history drops the oldest entry, not this one.
    const saved = p.setLibrary((items) => {
      before = items;
      const target = items.find((entry) => entry.id === item.id);
      if (!target) return items;
      if (
        !target.favorite &&
        items.some((other) => other.favorite && settingsKey(other.settings) === settingsKey(target.settings))
      ) {
        duplicate = true;
        return items;
      }
      // Re-check against the merged library: another tab may have filled the last slot since this render.
      if (!target.favorite && items.filter((entry) => entry.favorite).length >= 50) {
        full = true;
        return items;
      }
      return limitLibrary([
        { ...target, favorite: !target.favorite, date: new Date().toISOString() },
        ...items.filter((entry) => entry.id !== item.id),
      ]);
    });
    if (duplicate) p.notify('This crosshair is already a favorite.', 'warning');
    else if (full) p.notify('Favorite limit reached.', 'warning');
    else if (!saved) p.notify('Change could not be saved on this device.', 'error');
    else if (item.favorite)
      p.notify(`${item.name} moved to Recent imports.`, 'info', {
        label: 'Undo',
        run: () => refavorite(item.id, before),
      });
  }
  /** Undo an unfavorite: back to its place among the favorites, with the recent entry it may have pushed out. */
  function refavorite(id: string, before: Saved[]) {
    let full = false;
    const saved = p.setLibrary((items) => {
      const old = before.find((entry) => entry.id === id);
      if (!old || items.some((entry) => entry.id === id && entry.favorite)) return items;
      const favorites = items.filter((entry) => entry.favorite);
      if (favorites.length >= 50) {
        full = true;
        return items;
      }
      favorites.splice(before.filter((entry) => entry.favorite).indexOf(old), 0, old);
      const kept = items.filter((entry) => !entry.favorite && entry.id !== id);
      const ids = new Set(items.map((entry) => entry.id));
      const pushedOut = before.filter((entry) => !entry.favorite && !ids.has(entry.id));
      return limitLibrary([...favorites, ...kept, ...pushedOut]);
    });
    if (full) p.notify('Favorite limit reached.', 'warning');
    else if (!saved) p.notify('Change could not be saved on this device.', 'error');
    else setSelectedId(id);
  }
  return (
    <main className="collection-page" aria-label="Crosshair library">
      <div className="collection-heading">
        <div>
          <p className="eyebrow">Your collection</p>
          <h1>Your crosshair library</h1>
          <p className="intro">Save a name or player nickname. Preview, copy, or edit any saved crosshair.</p>
        </div>
        <span className="collection-count">
          {favorites.length} saved · {50 - favorites.length} of 50 slots free
        </span>
      </div>
      <section className="sync-panel" aria-label="Steam library sync">
        <div>
          <p className="sync-label" aria-label="Library sync status" aria-live="polite">
            {syncLabel}
          </p>
          <p>
            {p.user
              ? `Private library · Steam ${p.user.steamId}`
              : 'Use Steam to access your private collection across devices. Drafts and recent imports stay on this device.'}
          </p>
          {p.error && <p className="error-text">{p.error}</p>}
        </div>
        <div className="sync-actions">
          {p.user ? (
            <>
              <button disabled={p.syncing} aria-busy={p.syncing} onClick={p.onRetry}>
                {p.syncing ? 'Syncing…' : p.status === 'synced' ? 'Sync now' : 'Retry sync'}
              </button>
              <button onClick={p.onSignOut}>Sign out</button>
            </>
          ) : p.available ? (
            <a
              className="steam-sign-in"
              href={`${p.signIn}?returnTo=${encodeURIComponent('/?view=library')}`}
            >
              <SteamMark />
              <span>
                Sign in with Steam<span className="sr-only"> to sync your library</span>
              </span>
            </a>
          ) : (
            <span className="section-note">
              Steam sign-in is unavailable on this host. Local saving and backups still work.
            </span>
          )}
        </div>
      </section>
      <RecoveryPanels
        user={p.user}
        damaged={p.damaged}
        onRecoverQueue={p.onRecoverQueue}
        onReplaceGuest={p.onReplaceGuest}
        notify={p.notify}
      />
      {p.conflictCopies.length > 0 && (
        <section className="guest-merge" aria-label="Changed on two devices">
          <p>
            Changed here and on another device at the same time, so both versions were kept:{' '}
            {p.conflictCopies.join(', ')}. Compare them and remove the one you do not want.
          </p>
          <button className="quiet-button" onClick={p.onDismissConflicts}>
            Dismiss
          </button>
        </section>
      )}
      {p.user && p.hasGuestFavorites && (
        <section className="guest-merge">
          <p>
            This device has saved crosshairs outside your Steam library. Add them without replacing your
            online collection. Exact duplicates are skipped.
          </p>
          <button className="primary-button" onClick={p.onMerge}>
            Add this device's saved crosshairs
          </button>
        </section>
      )}
      {(duplicates || favorites.length >= 50) && (
        <section className="guest-merge">
          <p>
            {favorites.length >= 50
              ? 'All 50 slots are full. Remove a favorite or edit an existing one.'
              : 'Some favorites have identical settings. Review them before removing any copies.'}
          </p>
          {duplicates && (
            <button
              onClick={() => {
                setFilter('duplicates');
                setSearch('');
              }}
            >
              Review duplicates
            </button>
          )}
          <button onClick={p.onBackup}>Export backup</button>
        </section>
      )}
      <div className="collection-layout">
        <section className="collection-list-panel">
          <div className="library-tools">
            <div className="search-box">
              <Search size={16} />
              <input
                aria-label="Search crosshairs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or player nickname"
              />
            </div>
            <select aria-label="Library filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="favorites">Saved crosshairs</option>
              {(duplicates || filter === 'duplicates') && (
                <option value="duplicates">Duplicate favorites</option>
              )}
              <option value="history">Recent imports</option>
              <option value="all">All crosshairs</option>
            </select>
          </div>
          <p className="section-note">
            Up to 50 saved crosshairs. Recent history is separate and keeps up to 20 entries on this device.
          </p>
          <div className="collection-list">
            {visible.map((item) => (
              <article className={`library-item ${selected?.id === item.id ? 'selected' : ''}`} key={item.id}>
                <button
                  className="library-preview"
                  aria-label={`Preview ${item.name}`}
                  aria-pressed={selected?.id === item.id}
                  onClick={() => {
                    setSelectedId(item.id);
                    revealDetail();
                  }}
                >
                  <Preview settings={item.settings} zoom={2} decorative fit />
                </button>
                <div className="library-info">
                  {renaming === item.id ? (
                    <input
                      autoFocus
                      aria-label="Rename crosshair"
                      value={rename}
                      maxLength={80}
                      onChange={(e) => setRename(e.target.value)}
                      onBlur={() => finishRename(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <strong>{item.name}</strong>
                  )}
                  <span className={`library-badge ${item.favorite ? 'favorite' : 'history'}`}>
                    {item.favorite ? 'Favorite' : 'Recent history'}
                  </span>
                </div>
                <div className="library-item-actions">
                  <button
                    aria-label={`Edit ${item.name}`}
                    title="Open in the editor"
                    onClick={() => p.onLoad(item)}
                  >
                    Edit
                  </button>
                  <button
                    className="icon-button"
                    aria-label={`Copy ${item.name}`}
                    title="Copy code"
                    onClick={() => p.onCopy(encode(item.settings), 'Share code')}
                  >
                    <Copy size={16} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={`Rename ${item.name}`}
                    onClick={() => {
                      setRename(item.name);
                      setRenaming(item.id);
                    }}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className={`icon-button ${item.favorite ? 'favorite' : ''}`}
                    aria-label={`${item.favorite ? 'Unfavorite' : 'Favorite'} ${item.name}`}
                    onClick={() => toggleFavorite(item)}
                  >
                    <Star size={15} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => remove(item)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            ))}
            {!visible.length && (
              <div className="empty-library">
                <Bookmark size={32} />
                <h2>
                  {search
                    ? 'No matching crosshairs.'
                    : filter === 'history'
                      ? 'No recent imports.'
                      : 'Your collection starts here.'}
                </h2>
                <p>
                  {search
                    ? 'Try another name or clear the filters to see your collection.'
                    : 'Import a code in the editor, then save it with a name or player nickname.'}
                </p>
                {search && (
                  <button
                    onClick={() => {
                      setSearch('');
                      setFilter('all');
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}
          </div>
          {removed.length > 0 && (
            <section className="library-recovery" aria-label="Recently removed crosshairs">
              <p>Removed crosshairs can be restored while this library stays open.</p>
              {removed.map((item) => (
                <div key={item.id}>
                  <span>Removed {item.name}</span>
                  <button aria-label={`Undo removal of ${item.name}`} onClick={() => undo(item)}>
                    Undo
                  </button>
                </div>
              ))}
            </section>
          )}
          <div className="collection-backups">
            <button onClick={p.onRestore}>
              <Upload size={15} />
              Restore backup
            </button>
            <button onClick={p.onBackup}>
              <Download size={15} />
              Export library
            </button>
          </div>
        </section>
        <section className="selected-crosshair" aria-label="Selected crosshair">
          {selected ? (
            <>
              <h2 ref={detailHeading} tabIndex={-1}>
                {selected.name}
              </h2>
              <div className="collection-map">
                <Preview settings={selected.settings} zoom={2} fit paused />
              </div>
              <label className="field-label" htmlFor="selected-code">
                CS2 share code
              </label>
              <textarea
                id="selected-code"
                className="selected-code"
                aria-label="Selected crosshair code"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.focus();
                  e.currentTarget.select();
                }}
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.currentTarget.select()}
                onSelect={(e) => e.currentTarget.select()}
                value={encode(selected.settings)}
                readOnly
              />
              <button
                className="primary-button full"
                onClick={() => p.onCopy(encode(selected.settings), 'Share code')}
              >
                <Copy size={16} />
                Copy code
              </button>
              <div className="split-actions selected-exports">
                <button onClick={() => p.onCopyLink(selected)}>
                  <Link size={15} />
                  Copy link
                </button>
                <button onClick={() => p.onDownload(selected)}>
                  <Download size={15} />
                  Download .cfg
                </button>
              </div>
              <button className="quiet-button full" onClick={() => p.onCompare(selected.settings)}>
                Compare with current
              </button>
              <button className="quiet-button full" onClick={() => p.onLoad(selected)}>
                <Pencil size={15} />
                Edit crosshair
              </button>
              <p className="section-note">
                Editing opens a working draft. Your saved copy changes only when you choose Update saved
                crosshair.
              </p>
            </>
          ) : (
            <p className="section-note">Select a saved crosshair to preview it here.</p>
          )}
        </section>
      </div>
    </main>
  );
}

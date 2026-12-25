import { newId } from './ids';
import { salvageLibrary } from './library-recovery';
import { limitLibrary, settingsKey, validateLibrary, type Saved } from './storage';

export const BACKUP_MAX_BYTES = 500000;

export function backupFile(library: Saved[]): string {
  return JSON.stringify({ version: 1, entries: library }, null, 2);
}

const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/**
 * The entries in a parsed file, or null when it is not one the studio writes. Besides backups, that is an original
 * downloaded from the recovery panel: a device's library (a plain list) or an account's unsynced changes, whose
 * favorites are stored without the fields that only matter locally.
 */
export function backupEntries(data: unknown): unknown[] | null {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  if ('version' in data && 'entries' in data) return Array.isArray(data.entries) ? data.entries : null;
  if ('base' in data && 'entries' in data && 'history' in data)
    return [
      ...items(data.entries).map((entry) =>
        entry && typeof entry === 'object' ? { ...entry, alias: '', favorite: true, date: '' } : entry,
      ),
      ...items(data.history),
    ];
  return null;
}

/**
 * Read a library backup file. Entries that cannot be read are left out and counted, so one bad entry does not cost
 * the rest. Throws a message fit to show the user when nothing can be used.
 */
export function parseBackup(text: string): { entries: Saved[]; unreadable: number } {
  const data = JSON.parse(text) as unknown;
  const stored = backupEntries(data);
  if (!stored) throw Error('This file is not a library backup.');
  if (!Array.isArray(data) && 'version' in (data as object) && (data as { version: unknown }).version !== 1)
    throw Error('Unsupported backup version.');
  const favorites = stored.filter((item) => (item as Saved | null)?.favorite === true).length;
  if (favorites > 50 || stored.length - favorites > 20) throw Error('Backup exceeds library limits.');
  const { entries } = salvageLibrary(stored);
  if (stored.length && !entries.length) {
    let reason = '';
    try {
      validateLibrary(stored);
    } catch (error) {
      if (error instanceof Error) reason = ' ' + error.message;
    }
    throw Error('No crosshair in this backup can be read.' + reason);
  }
  return { entries, unreadable: stored.length - entries.length };
}

export type BackupMerge = {
  library: Saved[];
  /** Backup entries now in the library. */
  added: number;
  /** Backup entries already saved (or already in history), so not added again. */
  duplicates: number;
  /** New backup entries left out because the library was at its limits. */
  overLimit: number;
};

/**
 * Add backup entries to the library. Every existing entry is kept, even two favorites with the
 * same settings. A backup entry already saved (or already in history) is skipped, clashing ids
 * get fresh ones, and the result stays within limits.
 */
export function mergeBackupDetails(library: Saved[], entries: Saved[]): BackupMerge {
  const key = (item: Saved) => settingsKey(item.settings) + (item.favorite ? 'saved' : 'recent');
  const keys = new Set(library.map(key));
  const ids = new Set(library.map((item) => item.id));
  const added = entries
    .filter((item) => {
      if (keys.has(key(item))) return false;
      keys.add(key(item));
      return true;
    })
    .map((item) => {
      if (ids.has(item.id)) item = { ...item, id: newId() };
      ids.add(item.id);
      return item;
    });
  const merged = limitLibrary([...library, ...added]);
  const kept = new Set(merged);
  const fitted = added.filter((item) => kept.has(item)).length;
  return {
    library: merged,
    added: fitted,
    duplicates: entries.length - added.length,
    overLimit: added.length - fitted,
  };
}

/** What a restore did, in words, and how to show it. */
export function backupMergeMessage(
  { added, duplicates, overLimit }: BackupMerge,
  unreadable = 0,
): {
  text: string;
  tone: 'success' | 'warning' | 'info';
} {
  const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
  const skipped = unreadable
    ? ` ${entries(unreadable)} could not be read and ${unreadable === 1 ? 'was' : 'were'} skipped.`
    : '';
  if (!added && !overLimit && !unreadable)
    return { text: 'Everything in this backup is already in your library.', tone: 'info' };
  const parts = [`Backup merged: ${entries(added)} added`];
  if (duplicates) parts.push(`${duplicates} already saved`);
  if (overLimit)
    return {
      text: `${parts.join(', ')}. ${entries(overLimit)} did not fit within the library limits (50 favorites, 20 recent). Remove some to make room, then restore again.${skipped}`,
      tone: 'warning',
    };
  return { text: parts.join(', ') + '.' + skipped, tone: unreadable ? 'warning' : 'success' };
}

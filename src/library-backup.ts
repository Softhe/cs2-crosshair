import { newId } from './ids';
import { limitLibrary, settingsKey, validateLibrary, type Saved } from './storage';

export const BACKUP_MAX_BYTES = 500000;

export function backupFile(library: Saved[]): string {
  return JSON.stringify({ version: 1, entries: library }, null, 2);
}

/** Validate a library backup file. Throws a message fit to show the user. */
export function parseBackup(text: string): Saved[] {
  const data = JSON.parse(text);
  if (data.version !== 1) throw Error('Unsupported backup version.');
  const entries = validateLibrary(data.entries);
  if (entries.filter((i) => i.favorite).length > 50 || entries.filter((i) => !i.favorite).length > 20)
    throw Error('Backup exceeds library limits.');
  return entries;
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

export function mergeBackup(library: Saved[], entries: Saved[]): Saved[] {
  return mergeBackupDetails(library, entries).library;
}

/** What a restore did, in words, and how to show it. */
export function backupMergeMessage({ added, duplicates, overLimit }: BackupMerge): {
  text: string;
  tone: 'success' | 'warning' | 'info';
} {
  const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
  if (!added && !overLimit)
    return { text: 'Everything in this backup is already in your library.', tone: 'info' };
  const parts = [`Backup merged: ${entries(added)} added`];
  if (duplicates) parts.push(`${duplicates} already saved`);
  if (overLimit)
    return {
      text: `${parts.join(', ')}. ${entries(overLimit)} did not fit within the library limits (50 favorites, 20 recent). Remove some to make room, then restore again.`,
      tone: 'warning',
    };
  return { text: parts.join(', ') + '.', tone: 'success' };
}

import { newId } from './ids';
import { limitLibrary, readRaw, removeRaw, validateLibrary, write, writeRaw, type Saved } from './storage';

/** Parse stored text; undefined when it is not JSON at all. */
export function parseStored(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/** Keep every entry that can be read. `lost` means the stored text holds something `entries` does not. */
export function salvageLibrary(value: unknown): { entries: Saved[]; lost: boolean } {
  try {
    return { entries: validateLibrary(value), lost: false };
  } catch {
    if (!Array.isArray(value)) return { entries: [], lost: true };
  }
  const entries = value.flatMap((item) => {
    // An alias the current rules reject is no reason to lose the crosshair.
    for (const candidate of [item, { ...item, alias: '' }])
      try {
        return validateLibrary([candidate]);
      } catch {
        /* Try without the alias, then leave the entry out. */
      }
    return [];
  });
  // Checked together once more, so entries sharing an ID get their own.
  return { entries: validateLibrary(limitLibrary(entries)), lost: true };
}

/** Whether reading gave any entry a new ID, which must be stored before anything refers to it. */
export function idsRepaired(value: unknown, entries: Saved[]): boolean {
  return Array.isArray(value) && entries.some((entry, i) => (value[i] as Saved | undefined)?.id !== entry.id);
}

const MAX_ORIGINALS = 9;
const originalKey = (key: string, n: number) => `${key}-unreadable${n > 1 ? '-' + n : ''}`;
/** The unreadable originals set aside for a storage key, exactly as they were stored. */
export function originals(key: string): string[] {
  return Array.from({ length: MAX_ORIGINALS }, (_, i) => readRaw(originalKey(key, i + 1))).filter(
    (raw) => raw !== null,
  );
}
/** Copy an unreadable original beside its key, never over an earlier one. False when it could not be stored. */
export function setAside(key: string, raw: string): boolean {
  if (originals(key).includes(raw)) return true;
  for (let n = 1; n <= MAX_ORIGINALS; n++)
    if (readRaw(originalKey(key, n)) === null) return writeRaw(originalKey(key, n), raw);
  return false;
}
export function discardOriginals(key: string): void {
  for (let n = 1; n <= MAX_ORIGINALS; n++) removeRaw(originalKey(key, n));
}

export const GUEST_KEY = 'library';
/** The last text read and what it became, so rereading the same text gives the same entries and IDs. */
let guest: { raw: string; entries: Saved[]; blocked: boolean } | null = null;
/**
 * The library stored on this device. When some of it cannot be read, the original is set aside before the
 * readable part replaces it. If the original cannot be set aside, nothing is replaced (see `guestBlocked`).
 */
export function loadLibrary(): Saved[] {
  const raw = readRaw(GUEST_KEY);
  if (raw === null) {
    guest = null;
    return [];
  }
  const known = guest?.raw === raw ? guest : null;
  if (known && !known.blocked) return known.entries;
  const value = parseStored(raw);
  const { entries, lost } = known
    ? { entries: known.entries, lost: true }
    : value === null
      ? { entries: [], lost: false }
      : salvageLibrary(value);
  guest = { raw, entries, blocked: lost && !setAside(GUEST_KEY, raw) };
  if (!guest.blocked && (lost || idsRepaired(value, entries))) replaceGuest(entries);
  return entries;
}
function replaceGuest(entries: Saved[]): boolean {
  if (!write(GUEST_KEY, entries, false)) return false;
  guest = { raw: JSON.stringify(entries), entries, blocked: false };
  return true;
}
/** The stored guest library when it is partly unreadable and has no copy: saving now would destroy it. */
export function guestBlocked(): string | null {
  return guest?.blocked && readRaw(GUEST_KEY) === guest.raw ? guest.raw : null;
}
/** Replace a blocked guest library with its readable part. Only on the user's explicit choice. */
export function replaceBlockedGuest(): boolean {
  return guestBlocked() === null || replaceGuest(guest!.entries);
}

/** Give later entries with an already used ID their own. */
export function separateIds<T extends { id: string }>(entries: T[]): T[] {
  const ids = new Set<string>();
  return entries.map((entry) => {
    const next = ids.has(entry.id) ? { ...entry, id: newId() } : entry;
    ids.add(next.id);
    return next;
  });
}

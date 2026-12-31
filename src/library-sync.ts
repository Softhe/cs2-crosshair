import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { read, readRaw, write, settingsKey, type Saved } from './storage';
import {
  GUEST_KEY,
  guestBlocked,
  idsRepaired,
  loadLibrary,
  parseStored,
  replaceBlockedGuest,
  salvageLibrary,
  separateIds,
  setAside,
} from './library-recovery';
import { newId } from './ids';
import { cleanName, migrateSettings, type Settings } from './model';
export type CloudEntry = { id: string; name: string; settings: Settings };
export type Snapshot = { revision: number; entries: CloudEntry[] };
export type Queue = {
  base: Snapshot;
  entries: CloudEntry[];
  history: Saved[];
  versions?: Record<string, number>;
};
export type UpdateLibrary = (update: SetStateAction<Saved[]>) => boolean;
export class LibraryStorageError extends Error {
  constructor(
    message = 'Changes could not be saved on this device. Free browser storage or export a backup.',
  ) {
    super(message);
  }
}
/** Unsynced changes that cannot be read. `readable` counts the ones that can; `kept` means a copy is stored. */
export type DamagedQueue = { steamId: string; raw: string; readable: number; kept: boolean };
export class UnreadableQueueError extends Error {
  constructor(readonly damaged: DamagedQueue) {
    super('Some changes waiting to sync cannot be read. Open Library to choose how to continue.');
  }
}
/** The server's sync budget is spent; local changes stay queued and retry once the window reopens. */
export class SyncRateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    super(
      `Too many sync attempts. Your changes are saved on this device and will sync automatically in about ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    );
  }
}
export function retryAfterSeconds(response: Response): number {
  const value = Number(response.headers.get('Retry-After'));
  return Number.isFinite(value) && value > 0 ? value : 60;
}
export function syncErrorMessage(error: unknown): string {
  return error instanceof LibraryStorageError ||
    error instanceof SyncRateLimitError ||
    error instanceof UnreadableQueueError
    ? error.message
    : error instanceof Error && /limit|Invalid cloud/.test(error.message)
      ? error.message
      : 'Library sync is unavailable. Your saved local changes are retained.';
}
export function persistGuest(entries: Saved[]): void {
  if (guestBlocked() !== null)
    throw new LibraryStorageError(
      'Changes could not be saved, because some stored crosshairs cannot be read and have no copy. Open Library to download them first.',
    );
  if (!write(GUEST_KEY, entries, false)) throw new LibraryStorageError();
}
/** The guest library as stored now, which another tab may have changed since this one last rendered. */
export function storedGuest(fallback: Saved[]): Saved[] {
  return readRaw(GUEST_KEY) === null ? fallback : loadLibrary();
}
export function hasUnmergedGuestFavorites(guest: Saved[], account: Saved[]): boolean {
  const keys = new Set(account.filter((e) => e.favorite).map((e) => settingsKey(e.settings)));
  return guest.some((e) => e.favorite && !keys.has(settingsKey(e.settings)));
}
export type SyncStatus = 'local' | 'loading' | 'synced' | 'pending' | 'error';
const API_TIMEOUT_MS = 12_000;
/** Delay before another pass when three in a row could not converge with the server. */
export const PENDING_RETRY_MS = 30_000;
function apiRequest(path: string, options: RequestInit = {}) {
  return fetch(path, { ...options, signal: timeoutSignal() });
}
export function validateSnapshot(value: unknown): Snapshot {
  const v = value as Snapshot;
  if (
    !v ||
    !Number.isSafeInteger(v.revision) ||
    v.revision < 0 ||
    !Array.isArray(v.entries) ||
    v.entries.length > 50
  )
    throw Error('Invalid cloud library.');
  const ids = new Set<string>();
  return {
    revision: v.revision,
    entries: v.entries.map((e) => {
      if (
        !e ||
        typeof e.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(e.id) ||
        ids.has(e.id) ||
        typeof e.name !== 'string' ||
        !cleanName(e.name).trim() ||
        e.name.length > 80
      )
        throw Error('Invalid cloud entry.');
      ids.add(e.id);
      return { id: e.id, name: cleanName(e.name), settings: migrateSettings(e.settings) };
    }),
  };
}
export function cloudFavorites(entries: Saved[]): CloudEntry[] {
  return entries.filter((e) => e.favorite).map(({ id, name, settings }) => ({ id, name, settings }));
}
const equal = (a: CloudEntry | undefined, b: CloudEntry | undefined) =>
  a === b || (!!a && !!b && a.name === b.name && settingsKey(a.settings) === settingsKey(b.settings));
export function mergeGuestFavorites(remote: CloudEntry[], guest: CloudEntry[]): CloudEntry[] {
  const result = [...remote];
  const keys = new Set(remote.map((e) => settingsKey(e.settings)));
  const ids = new Set(remote.map((e) => e.id));
  for (const entry of guest)
    if (!keys.has(settingsKey(entry.settings))) {
      const e = { ...entry, id: ids.has(entry.id) ? newId() : entry.id };
      result.push(e);
      keys.add(settingsKey(e.settings));
      ids.add(e.id);
    }
  if (result.length > 50) throw Error('Merge exceeds the 50 favorite limit. Remove some favorites first.');
  return result;
}
/** Same entries in the same order. */
const unchanged = (a: CloudEntry[], b: CloudEntry[]) =>
  a.length === b.length && a.every((entry, i) => entry.id === b[i]!.id && equal(entry, b[i]));
/** `copied` is told the name of each favorite both sides changed, which is therefore kept twice. */
export function mergeConflict(
  base: CloudEntry[],
  local: CloudEntry[],
  remote: CloudEntry[],
  copied?: (name: string) => void,
): CloudEntry[] {
  // With changes on one side only, take that side as it is, order included. Rebuilding the list in base order
  // would differ from what the server holds, so two devices would keep overwriting each other's order.
  if (unchanged(local, base) || unchanged(local, remote)) return remote;
  if (unchanged(remote, base)) return local;
  const b = new Map(base.map((e) => [e.id, e])),
    l = new Map(local.map((e) => [e.id, e])),
    r = new Map(remote.map((e) => [e.id, e]));
  const out: CloudEntry[] = [];
  for (const id of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
    const before = b.get(id),
      ours = l.get(id),
      theirs = r.get(id);
    if (equal(ours, before)) {
      if (theirs) out.push(theirs);
    } else if (equal(theirs, before) || equal(ours, theirs)) {
      if (ours) out.push(ours);
    } else {
      if (theirs) out.push(theirs);
      if (ours) out.push({ ...ours, id: theirs ? newId() : ours.id });
      if (ours && theirs) copied?.(ours.name);
    }
  }
  if (out.length > 50)
    throw Error('Conflicting changes exceed the favorite limit. Your pending library is retained.');
  return out;
}
/**
 * The base to merge the server's list against. When it is the list this device last sent, that save arrived although
 * its reply was lost, so edits made since are plain edits rather than a conflict with another device.
 */
export function mergeBase(base: CloudEntry[], sent: CloudEntry[] | null, remote: CloudEntry[]): CloudEntry[] {
  return sent && unchanged(sent, remote) ? sent : base;
}
/** The server's 429 deadline per account, kept across reloads so a reload does not send before Retry-After. */
const blockKey = (steamId: string) => 'sync-blocked.' + steamId;
function storedBlock(steamId: string): number {
  const until = read<unknown>(blockKey(steamId), 0);
  return typeof until === 'number' && Number.isFinite(until) ? until : 0;
}
function storeBlock(steamId: string, until: number) {
  write(blockKey(steamId), until);
}
export function queueKey(steamId: string) {
  if (!/^\d{17}$/.test(steamId)) throw Error('Invalid Steam account.');
  return 'steam-library.' + steamId;
}
export function persistQueue(steamId: string, queue: Queue) {
  if (JSON.stringify(read(queueKey(steamId), null)) === JSON.stringify(queue)) return;
  if (!write(queueKey(steamId), queue, false)) throw new LibraryStorageError();
}
/** The last queue text read, so rereading the same text gives the same entries and IDs. */
let known: { key: string; raw: string; queue: Queue } | null = null;
/** The stored queue, or null without one. Throws UnreadableQueueError rather than let a sync overwrite it. */
export function restoreQueue(id: string): Queue | null {
  const key = queueKey(id),
    raw = readRaw(key);
  if (raw === null) return null;
  if (known?.key === key && known.raw === raw) return known.queue;
  const q = parseStored(raw) as Queue | null | undefined;
  if (q === null) return null;
  let queue: Queue, repaired: boolean;
  try {
    // A favorite left out here would sync as a deletion, so favorites are read all or not at all.
    const history = salvageLibrary(q!.history);
    queue = {
      base: validateSnapshot(q!.base),
      entries: validateSnapshot({ revision: 0, entries: q!.entries }).entries,
      ...(q!.versions &&
      typeof q!.versions === 'object' &&
      !Array.isArray(q!.versions) &&
      Object.values(q!.versions).every((n) => Number.isSafeInteger(n) && n > 0)
        ? { versions: q!.versions }
        : {}),
      history: history.entries.filter((e) => !e.favorite),
    };
    if (history.lost && !setAside(key, raw)) throw Error('No copy.');
    repaired = history.lost || idsRepaired(q!.history, history.entries);
  } catch {
    throw new UnreadableQueueError({
      steamId: id,
      raw,
      readable: salvageQueue(raw).entries.length,
      kept: setAside(key, raw),
    });
  }
  known = { key, raw, queue };
  if (repaired && write(key, queue, false)) known.raw = JSON.stringify(queue);
  return queue;
}
/**
 * What can be read of a damaged queue: its history and the favorites added or changed since the last sync.
 * With no base, merging can only add to the account library; it never deletes from it.
 */
export function salvageQueue(raw: string): Queue {
  const q = parseStored(raw) as { base?: { entries?: unknown }; entries?: unknown; history?: unknown } | null;
  const favorites = (value: unknown) =>
    (Array.isArray(value) ? value : []).flatMap((entry) => {
      try {
        return validateSnapshot({ revision: 0, entries: [entry] }).entries;
      } catch {
        return [];
      }
    });
  const before = new Map(favorites(q?.base?.entries).map((e) => [e.id, e]));
  return {
    base: { revision: 0, entries: [] },
    entries: separateIds(favorites(q?.entries).filter((e) => !equal(before.get(e.id), e))).slice(0, 50),
    history: salvageLibrary(q?.history ?? []).entries.filter((e) => !e.favorite),
  };
}
function saved(entries: CloudEntry[]): Saved[] {
  return entries.map((e) => ({ ...e, alias: '', favorite: true, date: '' }));
}
function timeoutSignal(): AbortSignal | undefined {
  try {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return AbortSignal.timeout(API_TIMEOUT_MS);
    }
  } catch {
    /* Fall through to manual controller. */
  }
  try {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    return controller.signal;
  } catch {
    return undefined;
  }
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** The server or network failed, not the request: queued changes are kept and sync tries again by itself. */
export class SyncUnavailableError extends Error {
  constructor(readonly retryAfterSeconds = 0) {
    super('Library sync failed.');
  }
}
/** Wait before the next automatic attempt after `failures` consecutive outages: 5s doubling to 5 minutes, never less than the server asked. */
export function outageRetryMs(failures: number, retryAfterSeconds = 0): number {
  return Math.max(
    Math.min(300_000, 5000 * 2 ** Math.max(0, failures - 1)),
    Math.min(retryAfterSeconds, 3600) * 1000,
  );
}
async function fetchLibrary(url: string, init: RequestInit = {}, retries = 3): Promise<Response> {
  let retryAfter = 0;
  for (let attempt = 0; attempt < retries; attempt++) {
    if (attempt > 0) await sleep(300 * 2 ** (attempt - 1));
    try {
      const response = await apiRequest(url, init);
      if (response.status < 500) return response;
      retryAfter = Number(response.headers.get('Retry-After')) || 0;
      // The server named its own wait: hand it to the outer scheduler instead of retrying sooner.
      if (retryAfter > 0) break;
    } catch {
      /* Offline, timed out or refused: retried like a server outage. */
    }
  }
  throw new SyncUnavailableError(retryAfter);
}
/**
 * How long to wait for another tab's sync before taking over from it: longer than one request may take, so a tab that
 * is only slow keeps its turn, and one that is frozen or stuck cannot hold up the others.
 */
export const LOCK_WAIT_MS = API_TIMEOUT_MS + 3000;
/**
 * Waits for this account's turn to sync, so the tabs of one browser do not all send the same edit. Resolves to a
 * function that ends the turn; the browser ends it for a tab that closes or crashes. This only saves requests: the
 * server's revision check is what protects the data, so a tab goes ahead without a turn when it cannot get one.
 */
export async function syncTurn(steamId: string): Promise<() => void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return () => {};
  const take = (options: LockOptions) =>
    new Promise<() => void>((resolve, reject) => {
      locks
        .request('delli-sync.' + steamId, options, () => new Promise<void>((release) => resolve(release)))
        // After the turn began this only says that another tab took it over.
        .catch(reject);
    });
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), LOCK_WAIT_MS);
  try {
    return await take({ signal: waiting.signal });
  } catch {
    return await take({ steal: true }).catch(() => () => {});
  } finally {
    clearTimeout(timer);
  }
}
/** Nothing waits to be sent: the favorites are the ones the server last returned. */
const settled = (q: Queue) => JSON.stringify(q.entries) === JSON.stringify(q.base.entries);
/**
 * Another tab finished syncing, so its stored result needs no request here. The revision must have moved on: without
 * that, a queue with nothing to send can also be an edit that was undone while the server may already hold it.
 */
export function syncedElsewhere(before: Queue | null, incoming: Queue | null): boolean {
  return !!before && !!incoming && incoming.base.revision > before.base.revision && settled(incoming);
}
// Local counters track each favorite independently, including deletions and deliberate
// reversions. Only entries changed since the preceding local snapshot advance.
export function localEdit(q: Queue, entries: CloudEntry[]): Queue {
  const versions = new Map(Object.entries(q.versions ?? {}));
  const before = new Map(q.entries.map((e) => [e.id, e])),
    after = new Map(entries.map((e) => [e.id, e]));
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    if (!equal(before.get(id), after.get(id))) versions.set(id, (versions.get(id) ?? 0) + 1);
  }
  return { ...q, entries, versions: Object.fromEntries(versions) };
}

// Merge from the newer server snapshot. At equal counters the last stored edit
// wins. Never replace a newer remote change with an old tab's settled copy.
export function restoreOverwritten(mine: Queue, incoming: Queue): Queue {
  if (mine.base.revision > incoming.base.revision) return restoreOverwritten(incoming, mine);
  const same = mine.base.revision === incoming.base.revision;
  if (same && (!mine.versions || !incoming.versions)) return incoming;

  const before = new Map(mine.base.entries.map((e) => [e.id, e]));
  const ours = new Map(mine.entries.map((e) => [e.id, e]));
  const result = new Map(incoming.entries.map((e) => [e.id, e]));
  const versions = new Map(Object.entries(incoming.versions ?? {}));
  let changed = false;
  for (const id of new Set([...before.keys(), ...ours.keys(), ...Object.keys(mine.versions ?? {})])) {
    const old = before.get(id),
      own = ours.get(id),
      other = result.get(id);
    const version = mine.versions?.[id] ?? 0;

    if (same || (mine.versions && incoming.versions)) {
      if (!(version > (versions.get(id) ?? 0))) continue;
    } else if (equal(old, own) || !equal(old, other)) continue;
    if (version) versions.set(id, version);
    if (own) result.set(id, own);
    else result.delete(id);
    changed = true;
  }
  if (!changed) return incoming;
  if (result.size > 50)
    throw Error('Conflicting changes exceed the favorite limit. Your pending library is retained.');
  return { ...incoming, entries: [...result.values()], versions: Object.fromEntries(versions) };
}
// A different tab can commit while a GET or PUT reply is in flight. Never
// convert the older snapshot into a new local edit or move the base backwards.
export function applyReply(
  q: Queue,
  reply: Snapshot,
  base: CloudEntry[],
  copied?: (name: string) => void,
): Queue {
  if (reply.revision < q.base.revision) return q;
  return { ...localEdit(q, mergeConflict(base, q.entries, reply.entries, copied)), base: reply };
}
function reconcileDisk(q: Queue, disk: Queue, copied: (name: string) => void): Queue {
  if (q.versions && disk.versions) return restoreOverwritten(q, disk);
  return { ...disk, entries: mergeConflict(q.base.entries, q.entries, disk.entries, copied) };
}
export function useLibrarySync(guestLibrary: Saved[], setGuestLibrary: Dispatch<SetStateAction<Saved[]>>) {
  const [sessionState, setSessionState] = useState<'checking' | 'ready' | 'unavailable'>('checking');
  const [available, setAvailable] = useState(false),
    [error, setError] = useState<string | null>(null);
  const guestRef = useRef(guestLibrary);
  useEffect(() => {
    guestRef.current = guestLibrary;
  }, [guestLibrary]);
  const [damagedQueue, setDamagedQueue] = useState<DamagedQueue | null>(null);
  const fail = (cause: unknown) => {
    if (cause instanceof UnreadableQueueError) setDamagedQueue(cause.damaged);
    setError(syncErrorMessage(cause));
    setStatus('error');
  };
  const [user, setUser] = useState<{ steamId: string } | null>(null),
    [status, setStatus] = useState<SyncStatus>('loading'),
    [accountLibrary, setAccountLibrary] = useState<Saved[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [tick, setTick] = useState(0);
  const csrf = useRef(''),
    active = useRef<string | null>(null),
    queue = useRef<Queue | null>(null),
    generation = useRef(0),
    busy = useRef(false),
    rerun = useRef(false),
    /** This tab has its turn to sync, so no other tab is sending. */
    ownTurn = useRef(false),
    retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    outages = useRef(0),
    /** The list of the last save whose reply has not arrived. */
    unconfirmed = useRef<{ id: string; entries: CloudEntry[] } | null>(null),
    /** The next session check was started by a timer, not by the user or a focus change. */
    autoRetry = useRef(false),
    /** Epoch ms before which the server refused more syncs (429 Retry-After). Every trigger honors it, not just the timer. */
    blockedUntil = useRef(0);
  /** Favorites changed here and on another device at once, so both versions were kept. Until dismissed. */
  const [conflictCopies, setConflictCopies] = useState<string[]>([]);
  const copied = (name: string) =>
    setConflictCopies((names) => (names.includes(name) ? names : [...names, name]));
  const publish = (q: Queue) => setAccountLibrary([...saved(q.entries), ...q.history]);
  function scheduleRetry(id: string, delayMs: number) {
    clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      if (active.current === id) void synchronize(id, generation.current);
    }, delayMs);
  }
  /** The server's wait after a 429 is still running: keep the queue and the one scheduled retry. */
  function paused(id: string, epoch: number): boolean {
    const wait = Math.max(blockedUntil.current, storedBlock(id)) - Date.now();
    if (wait <= 0) return false;
    if (generation.current === epoch) fail(new SyncRateLimitError(Math.ceil(wait / 1000)));
    scheduleRetry(id, wait);
    return true;
  }
  /** `sessionChecked`: the caller has just confirmed this account's session and CSRF token, so the pass skips that request. */
  async function synchronize(id: string, epoch: number, sessionChecked = false) {
    if (paused(id, epoch)) return false;
    // A request that arrives mid-sync (another tab's storage event, a retry) runs once the current pass ends instead of being dropped.
    if (busy.current) {
      rerun.current = true;
      return false;
    }
    busy.current = true;
    rerun.current = false;
    setSyncing(true);
    let endTurn: (() => void) | undefined;
    /** False when there is nothing left to do here: another tab synced meanwhile, or was told to wait by the server. */
    const takeTurn = async () => {
      endTurn = await syncTurn(id);
      ownTurn.current = !!navigator.locks;
      return generation.current === epoch && active.current === id && !paused(id, epoch);
    };
    try {
      // Reading needs no turn, so opening or focusing a tab never waits for the others.
      if (queue.current && !settled(queue.current)) {
        const asked = Date.now();
        if (!(await takeTurn())) return;
        // Firefox can grant the lock before delivering the previous owner's storage event.
        // Consume a completed save here only when it covers all of our edits.
        const completed = restoreQueue(id);
        if (
          ownTurn.current &&
          completed &&
          syncedElsewhere(queue.current, completed) &&
          restoreOverwritten(queue.current, completed) === completed &&
          Date.now() - asked <= 100
        ) {
          queue.current = completed;
          publish(completed);
          clearTimeout(retryTimer.current);
          outages.current = 0;
          rerun.current = false;
          unconfirmed.current = null;
          setError(null);
          setStatus('synced');
          return true;
        }
        // Another tab may have switched accounts during a real wait, so an earlier session check no longer counts.
        if (Date.now() - asked > 100) sessionChecked = false;
      }
      if (!sessionChecked) {
        const sessionResponse = await fetchLibrary('/api/session', { credentials: 'same-origin' });
        if (!sessionResponse.ok) throw Error('Session unavailable.');
        const session = await sessionResponse.json();
        if (generation.current !== epoch || active.current !== id) return;
        if (session.user?.steamId !== id) {
          generation.current++;
          active.current = null;
          queue.current = null;
          setUser(null);
          setAccountLibrary([]);
          setSyncing(false);
          setStatus('loading');
          setTick((t) => t + 1);
          return;
        }
        csrf.current = session.csrfToken;
      }
      const response = await fetchLibrary('/api/library', {
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrf.current },
      });
      if (!response.ok) throw Error('Library unavailable.');
      const remote = validateSnapshot(await response.json());
      if (generation.current !== epoch || active.current !== id) return;
      let q = queue.current ?? { base: remote, entries: remote.entries, history: [] };
      const disk = restoreQueue(id);
      if (disk) q = reconcileDisk(q, disk, copied);
      const sent = unconfirmed.current?.id === id ? unconfirmed.current.entries : null;
      q = applyReply(q, remote, mergeBase(q.base.entries, sent, remote.entries), copied);
      unconfirmed.current = null;
      persistQueue(id, q);
      queue.current = q;
      publish(q);
      for (let attempt = 0; attempt < 3; attempt++) {
        if (settled(q)) {
          clearTimeout(retryTimer.current);
          outages.current = 0;
          if (blockedUntil.current) storeBlock(id, 0);
          blockedUntil.current = 0;
          setError(null);
          setStatus('synced');
          return true;
        }
        if (attempt > 0) await sleep(300 * 2 ** (attempt - 1));
        setStatus('pending');
        if (!endTurn && !(await takeTurn())) return;
        const sent = q;
        unconfirmed.current = { id, entries: sent.entries };
        const put = await fetchLibrary(
          '/api/library',
          {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.current },
            body: JSON.stringify({ revision: sent.base.revision, entries: sent.entries }),
          },
          1,
        );
        // Answered: whatever the status, the outcome is known. A 5xx or a lost reply never gets here.
        unconfirmed.current = null;
        if (generation.current !== epoch || active.current !== id) return;
        if (put.status === 429) throw new SyncRateLimitError(retryAfterSeconds(put));
        if (!put.ok && put.status !== 409) throw Error('Library sync failed.');
        const latest = validateSnapshot(await put.json());
        let current = queue.current!;
        const disk = restoreQueue(id);
        if (disk) current = reconcileDisk(current, disk, copied);
        // A browser may resend a save whose reply was lost.
        q = applyReply(
          current,
          latest,
          put.status === 409 ? mergeBase(sent.base.entries, sent.entries, latest.entries) : sent.entries,
          copied,
        );
        persistQueue(id, q);
        queue.current = q;
        publish(q);
      }
      // Still diverged after three passes (other devices keep editing): try again later
      // instead of waiting for a focus or reconnect event that may never come.
      setStatus('pending');
      scheduleRetry(id, PENDING_RETRY_MS);
    } catch (cause) {
      if (generation.current === epoch) {
        fail(cause);
        if (cause instanceof SyncRateLimitError) {
          const delay = Math.min(cause.retryAfterSeconds, 3600) * 1000;
          blockedUntil.current = Date.now() + delay;
          storeBlock(id, blockedUntil.current);
          scheduleRetry(id, delay);
        }
        // An outage is not the user's to fix: keep the queue and retry with a growing pause.
        else if (cause instanceof SyncUnavailableError)
          scheduleRetry(id, outageRetryMs(++outages.current, cause.retryAfterSeconds));
        // The scheduled retry reads the stored queue, so it also carries any edit that asked for a rerun;
        // running that rerun now would skip the wait.
        if (cause instanceof SyncRateLimitError || cause instanceof SyncUnavailableError)
          rerun.current = false;
      }
    } finally {
      endTurn?.();
      ownTurn.current = false;
      busy.current = false;
      if (generation.current === epoch) setSyncing(false);
      if (rerun.current && active.current) {
        rerun.current = false;
        const next = active.current;
        queueMicrotask(() => {
          void synchronize(next, generation.current);
        });
      }
    }
  }
  useEffect(() => {
    const epoch = ++generation.current;
    let disposed = false,
      retry: ReturnType<typeof setTimeout> | undefined;
    // Re-checks after focus keep a known-ready header instead of flashing a disabled spinner, and automatic
    // retries keep saying that sign-in is unavailable.
    const automatic = autoRetry.current;
    autoRetry.current = false;
    setSessionState((state) => (state === 'ready' || automatic ? state : 'checking'));
    const unavailable = () => {
      setStatus('local');
      setAvailable(false);
      setSessionState('unavailable');
    };
    /** An outage hides the account library of someone signed in, so ask again without waiting for them. */
    const outage = (retryAfter = 0) => {
      unavailable();
      retry = setTimeout(
        () => {
          autoRetry.current = true;
          setTick((t) => t + 1);
        },
        outageRetryMs(++outages.current, retryAfter),
      );
    };
    void (async () => {
      let response: Response;
      try {
        response = await apiRequest('/api/session', { credentials: 'same-origin' });
      } catch {
        if (!disposed) outage();
        return;
      }
      try {
        if (!response.ok) {
          // Anything but a server failure (404 on a static host) will not change by asking again.
          if (disposed) return;
          if (response.status >= 500) outage(Number(response.headers.get('Retry-After')) || 0);
          else unavailable();
          return;
        }
        const session = await response.json();
        if (disposed) return;
        if (!session || !('user' in session)) throw Error('Invalid session.');
        outages.current = 0;
        setAvailable(true);
        setSessionState('ready');
        csrf.current = typeof session.csrfToken === 'string' ? session.csrfToken : '';
        const id = session.user?.steamId;
        if (id) {
          queueKey(id);
          setStatus('loading');
          active.current = id;
          queue.current = null;
          setAccountLibrary([]);
          setUser({ steamId: id });
          setDamagedQueue(null);
          setConflictCopies([]);
          try {
            queue.current = restoreQueue(id) ?? {
              base: { revision: 0, entries: [] },
              entries: [],
              history: [],
            };
          } catch (cause) {
            fail(cause);
            return;
          }
          setAccountLibrary(queue.current ? [...saved(queue.current.entries), ...queue.current.history] : []);
          await synchronize(id, epoch, true);
        } else {
          active.current = null;
          queue.current = null;
          setUser(null);
          setStatus('local');
        }
      } catch {
        if (!disposed) unavailable();
      }
    })();
    return () => {
      disposed = true;
      clearTimeout(retry);
      generation.current++;
    };
  }, [tick]);
  useEffect(() => {
    const retry = () => {
      const id = active.current;
      if (id) void synchronize(id, generation.current);
      else setTick((t) => t + 1);
    };
    // Focus and visibility often fire together; a running pass already fetches the latest state.
    // Reconnects always go through `retry`, so a pass that started offline gets one follow-up.
    const refresh = () => {
      if (busy.current || document.visibilityState === 'hidden') return;
      retry();
    };
    const changed = (event: StorageEvent) => {
      // A guest save in another tab: show it here too, so this tab's next save builds on it.
      if (!active.current && (event.key === 'delli.v3.library' || event.key === null)) {
        const latest = storedGuest(guestRef.current);
        guestRef.current = latest;
        setGuestLibrary(latest);
        return;
      }
      if (active.current && event.key === 'delli.v3.' + queueKey(active.current)) {
        try {
          let incoming = restoreQueue(active.current);
          if (queue.current && incoming) {
            const restored = restoreOverwritten(queue.current, incoming);
            if (restored !== incoming) persistQueue(active.current, restored);
            incoming = restored;
          }
          const historyOnly =
            incoming &&
            JSON.stringify(incoming.entries) === JSON.stringify(queue.current?.entries) &&
            incoming.base.revision === queue.current?.base.revision;
          const finished = !!navigator.locks && syncedElsewhere(queue.current, incoming);
          queue.current = incoming;
          setDamagedQueue(null);
          if (queue.current) publish(queue.current);
          if (historyOnly) return;
          // An edit from another tab during this tab's turn is merged when the running save is answered, like one made
          // here. Dropping that answer instead would make the save look like another device's edit.
          if (finished || !ownTurn.current) generation.current++;
          if (finished) {
            // Also drops this tab's own turn in the queue, retry and unanswered save: the result covers them.
            clearTimeout(retryTimer.current);
            outages.current = 0;
            rerun.current = false;
            unconfirmed.current = null;
            setError(null);
            setSyncing(false);
            setStatus('synced');
            return;
          }
          setStatus('pending');
          const id = active.current;
          const epoch = generation.current;
          queueMicrotask(() => {
            void synchronize(id, epoch);
          });
        } catch (cause) {
          fail(cause);
        }
      }
    };
    window.addEventListener('online', retry);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('storage', changed);
      clearTimeout(retryTimer.current);
    };
  }, []);
  const setLibrary: UpdateLibrary = (update) => {
    const id = active.current;
    if (!id) {
      try {
        // Build on what is stored, not this tab's copy: another tab may have saved since.
        const previous = storedGuest(guestRef.current);
        const next = typeof update === 'function' ? update(previous) : update;
        persistGuest(next);
        guestRef.current = next;
        setGuestLibrary(next);
        setError(null);
        setStatus('local');
        return true;
      } catch (cause) {
        fail(cause);
        return false;
      }
    }
    try {
      if (!queue.current) {
        restoreQueue(id);
        throw Error('Library unavailable.');
      }
      let q = queue.current;
      const disk = restoreQueue(id);
      if (disk) {
        q = reconcileDisk(q, disk, copied);
      }
      const previous = [...saved(q.entries), ...q.history];
      const next = typeof update === 'function' ? update(previous) : update;
      const entries = cloudFavorites(next);
      // The server rejects more than 50 favorites; queuing them would leave sync failing on every retry.
      if (entries.length > 50)
        throw Error('Your library is at the 50 favorite limit. Remove a favorite first.');
      const updated = {
        ...localEdit(q, entries),
        history: next.filter((e) => !e.favorite).slice(0, 20),
      };
      persistQueue(id, updated);
      queue.current = updated;
      publish(updated);
      if (
        JSON.stringify(entries) === JSON.stringify(q.entries) &&
        JSON.stringify(entries) === JSON.stringify(q.base.entries)
      )
        return true;
      setError(null);
      setStatus('pending');
      void synchronize(id, generation.current);
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    }
  };
  async function signOut(everywhere = false) {
    try {
      const response = await apiRequest(everywhere ? '/api/auth/logout?scope=all' : '/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrf.current },
      });
      // 401: the session had already ended, so this device is signed out. Other devices were not reached.
      if (!response.ok && (everywhere || response.status !== 401)) {
        fail(Error('Sign out failed.'));
        return false;
      }
      generation.current++;
      active.current = null;
      queue.current = null;
      setUser(null);
      setAccountLibrary([]);
      setError(null);
      setStatus('local');
      setSyncing(false);
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    }
  }
  /** Resolve a damaged queue: keep the account library, plus the readable changes when `recover`. */
  function recoverQueue(recover: boolean): boolean {
    const id = active.current;
    if (!id || damagedQueue?.steamId !== id) return false;
    try {
      // Another tab may have resolved it, or the text may have changed since the choice was offered.
      let next: Queue | null;
      try {
        next = restoreQueue(id);
      } catch (cause) {
        if (!(cause instanceof UnreadableQueueError) || cause.damaged.raw !== damagedQueue.raw) throw cause;
        const readable = salvageQueue(cause.damaged.raw);
        next = recover ? readable : { ...readable, entries: [] };
        persistQueue(id, next);
      }
      queue.current = next ?? { base: { revision: 0, entries: [] }, entries: [], history: [] };
      publish(queue.current);
      setDamagedQueue(null);
      setError(null);
      setStatus('pending');
      void synchronize(id, generation.current);
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    }
  }
  /** Replace a guest library that has no copy with its readable part, after the user downloaded the original. */
  function replaceGuest(): boolean {
    if (!replaceBlockedGuest()) return false;
    const entries = loadLibrary();
    guestRef.current = entries;
    setGuestLibrary(entries);
    if (!active.current) {
      setError(null);
      setStatus('local');
    }
    return true;
  }
  function mergeGuest() {
    if (!active.current || !queue.current) return false;
    try {
      return setLibrary((previous) => [
        // guestRef, not the render-time guestLibrary: a guest write since the last render must be merged too.
        ...saved(mergeGuestFavorites(cloudFavorites(previous), cloudFavorites(guestRef.current))),
        ...previous.filter((e) => !e.favorite),
      ]);
    } catch (cause) {
      fail(cause);
      return false;
    }
  }
  return {
    user,
    csrf,
    sessionState,
    status,
    syncing,
    error: status === 'error' ? error : null,
    available,
    library: user ? accountLibrary : guestLibrary,
    setLibrary,
    mergeGuest,
    conflictCopies: user ? conflictCopies : [],
    dismissConflicts: () => setConflictCopies([]),
    damagedQueue: user && damagedQueue?.steamId === user.steamId ? damagedQueue : null,
    recoverQueue,
    replaceGuest,
    hasGuestFavorites: !!user && hasUnmergedGuestFavorites(guestLibrary, accountLibrary),
    signIn: '/api/auth/steam',
    signOut,
    retry: async () => {
      const id = active.current;
      if (id) return await synchronize(id, generation.current);
      setTick((t) => t + 1);
      return false;
    },
  };
}

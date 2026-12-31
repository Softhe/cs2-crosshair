import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/model';
import { settingsKey, validateLibrary, type Saved } from '../src/storage';
import {
  SyncUnavailableError,
  outageRetryMs,
  SyncRateLimitError,
  retryAfterSeconds,
  cloudFavorites,
  hasUnmergedGuestFavorites,
  persistGuest,
  LibraryStorageError,
  LOCK_WAIT_MS,
  syncErrorMessage,
  mergeBase,
  mergeConflict,
  mergeGuestFavorites,
  persistQueue,
  queueKey,
  applyReply,
  localEdit,
  restoreOverwritten,
  syncedElsewhere,
  syncTurn,
  validateSnapshot,
  type CloudEntry,
} from '../src/library-sync';
const item = (id: string, name = id, length = 8): CloudEntry => ({
  id,
  name,
  settings: { ...defaults, cl_crosshair_length: length },
});
const account = '76561198000000001';
test('library validation preserves IDs and migrates legacy entries', () => {
  const entry = { ...item('stable'), favorite: true, alias: '', date: '2026-10-15' };
  assert.equal(validateLibrary([entry])[0]!.id, 'stable');
  const migrated = validateLibrary([{ ...entry, id: undefined }])[0]!;
  assert.match(migrated!.id, /^[a-z0-9-]+$/i);
  assert.equal(validateLibrary([migrated])[0]!.id, migrated!.id);
});
test('settings identity ignores insertion order', () => {
  const reversed = Object.fromEntries(Object.entries(defaults).reverse());
  assert.equal(settingsKey(defaults), settingsKey(reversed as typeof defaults));
});
test('guest merge preserves cloud identity and naming for exact settings duplicates', () => {
  const cloud = item('cloud', 'Cloud name');
  const guest = item('guest', 'Guest name');
  assert.deepEqual(mergeGuestFavorites([cloud], [guest]), [cloud]);
  assert.equal(mergeGuestFavorites([cloud], [item('other', 'Other', 9)]).length, 2);
});
test('cloud payload excludes local history and aliases', () => {
  const values: Saved[] = [
    { ...item('favorite'), favorite: true, alias: 'private', date: 'today' },
    { ...item('history'), favorite: false, alias: 'private', date: 'today' },
  ];
  assert.deepEqual(cloudFavorites(values), [item('favorite')]);
});
test('three-way merge preserves independent edits and both deletions', () => {
  const base = [item('a'), item('b'), item('c'), item('d')];
  const local = [item('a', 'Local'), item('b'), item('d')];
  const remote = [item('a'), item('b', 'Remote'), item('c')];
  assert.deepEqual(mergeConflict(base, local, remote), [item('a', 'Local'), item('b', 'Remote')]);
});
test('three-way merge duplicates divergent edits rather than losing a version', () => {
  const merged = mergeConflict([item('a')], [item('a', 'Local', 9)], [item('a', 'Remote', 10)]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]!.id, 'a');
  assert.equal(merged[0]!.name, 'Remote');
  assert.notEqual(merged[1]!.id, 'a');
  assert.equal(merged[1]!.name, 'Local');
});
test('delete against concurrent edit preserves the edited version', () => {
  assert.deepEqual(mergeConflict([item('a')], [], [item('a', 'Changed')]), [item('a', 'Changed')]);
  assert.deepEqual(mergeConflict([item('a')], [item('a', 'Changed')], []), [item('a', 'Changed')]);
  assert.deepEqual(mergeConflict([item('a')], [], [item('a')]), []);
});
test('snapshot validation rejects duplicate IDs, malformed revisions and unsafe settings', () => {
  assert.throws(() => validateSnapshot({ revision: -1, entries: [] }));
  assert.throws(() => validateSnapshot({ revision: 0, entries: [item('a'), item('a')] }));
  assert.throws(() => validateSnapshot({ revision: 0, entries: [{ ...item('a'), settings: { quit: 1 } }] }));
  assert.deepEqual(validateSnapshot({ revision: 2, entries: [{ ...item('a'), alias: 'private' }] }), {
    revision: 2,
    entries: [item('a')],
  });
});
test('durable snapshots isolate accounts and surface storage failure', () => {
  const store = new Map<string, string>();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { setItem: (key: string, value: string) => store.set(key, value) },
  });
  try {
    const queue = { base: { revision: 1, entries: [] }, entries: [item('a')], history: [] };
    persistQueue(account, queue);
    persistQueue('76561198000000002', { ...queue, entries: [item('b')] });
    assert.notEqual(queueKey(account), queueKey('76561198000000002'));
    assert.equal(store.size, 2);
    assert.equal(JSON.parse(store.get('delli.v3.' + queueKey(account))!).entries[0].id, 'a');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        setItem: () => {
          throw Error('Quota');
        },
      },
    });
    assert.throws(() => persistQueue(account, queue), /could not be saved/);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
test('capacity conflicts retain all entries by failing instead of truncating', () => {
  assert.throws(
    () =>
      mergeConflict(
        [],
        Array.from({ length: 30 }, (_, n) => item('l' + n)),
        Array.from({ length: 30 }, (_, n) => item('r' + n)),
      ),
    /limit/,
  );
  assert.throws(
    () =>
      mergeGuestFavorites(
        Array.from({ length: 50 }, (_, n) => item('r' + n, 'R', n)),
        [item('new', 'New', 100)],
      ),
    /limit/,
  );
});

test('persistence failure has a truthful message and leaves previous guest data intact', () => {
  const previous = JSON.stringify([{ ...item('old'), favorite: true }]);
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => previous,
      setItem: () => {
        throw Error('Quota');
      },
    },
  });
  try {
    assert.throws(() => persistGuest([]), LibraryStorageError);
    assert.match(syncErrorMessage(new LibraryStorageError()), /^Changes could not be saved on this device/);
    assert.doesNotMatch(syncErrorMessage(new LibraryStorageError()), /retained/);
    assert.match(syncErrorMessage(new TypeError('Network offline')), /saved local changes are retained/);
    assert.equal(localStorage.getItem('delli.v3.library'), previous);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
test('guest merge invitation only covers missing favorite settings', () => {
  const favorite = (entry: CloudEntry): Saved => ({ ...entry, favorite: true, alias: '', date: '' });
  assert.equal(hasUnmergedGuestFavorites([favorite(item('g'))], [favorite(item('cloud', 'Cloud'))]), false);
  assert.equal(hasUnmergedGuestFavorites([favorite(item('g', 'G', 9))], [favorite(item('cloud'))]), true);
  assert.equal(hasUnmergedGuestFavorites([{ ...favorite(item('history')), favorite: false }], []), false);
});
test('unchanged durable snapshots do not trigger cross-tab storage ping-pong', () => {
  const q = { base: { revision: 0, entries: [] }, entries: [], history: [] };
  let writes = 0;
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => JSON.stringify(q), setItem: () => writes++ },
  });
  try {
    persistQueue(account, q);
    assert.equal(writes, 0);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
test('cloud snapshots migrate legacy heights above the supported max instead of failing sync', () => {
  const legacy = { ...item('tall'), settings: { ...defaults, cl_crosshair_screen_height: 40000 } };
  assert.equal(
    validateSnapshot({ revision: 3, entries: [legacy] }).entries[0]!.settings.cl_crosshair_screen_height,
    16384,
  );
  assert.throws(() =>
    validateSnapshot({
      revision: 3,
      entries: [{ ...legacy, settings: { ...legacy.settings, cl_crosshair_length: 999 } }],
    }),
  );
});
test('rate-limited syncs explain the automatic retry and honor Retry-After', () => {
  const error = new SyncRateLimitError(
    retryAfterSeconds(new Response(null, { status: 429, headers: { 'Retry-After': '125' } })),
  );
  assert.equal(error.retryAfterSeconds, 125);
  assert.match(syncErrorMessage(error), /^Too many sync attempts\. .*about 3 minutes\.$/);
  assert.equal(retryAfterSeconds(new Response(null, { status: 429 })), 60);
  assert.match(new SyncRateLimitError(30).message, /about 1 minute\.$/);
});

test('outage retries start at 5 seconds, double to 5 minutes and never undercut Retry-After', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 7, 20].map((n) => outageRetryMs(n)),
    [5000, 10000, 20000, 40000, 300000, 300000],
  );
  assert.equal(outageRetryMs(1, 30), 30000);
  assert.equal(outageRetryMs(7, 30), 300000);
  assert.equal(outageRetryMs(1, 99999), 3600000);
  assert.equal(
    syncErrorMessage(new SyncUnavailableError(5)),
    'Library sync is unavailable. Your saved local changes are retained.',
  );
});
test('devices that changed nothing take the server order instead of rewriting it', () => {
  // One device added "new" at the front; the other still lists the older favorites.
  const before = [item('a'), item('b')];
  const server = [item('new'), item('a'), item('b')];
  assert.deepEqual(mergeConflict(before, before, server), server);
  assert.deepEqual(mergeConflict(before, server, before), server);
  // The stored copy of a change already in hand is the same change, not a reason to reorder it.
  assert.deepEqual(mergeConflict(before, server, server), server);
  const reordered = [item('b'), item('a')];
  assert.deepEqual(mergeConflict(before, before, reordered), reordered);
});

test('edits made after a save whose reply was lost are not a conflict', () => {
  const base = [item('a', 'A', 1)],
    sent = [item('a', 'A', 2)],
    local = [item('a', 'A', 3)];
  assert.deepEqual(mergeConflict(mergeBase(base, sent, sent), local, sent), local);
  // Another device's list is still merged against the common base.
  const other = [item('a', 'A', 4)];
  assert.equal(mergeConflict(mergeBase(base, sent, other), local, other).length, 2);
});
test('a favorite kept twice is reported once, by name', () => {
  const names: string[] = [];
  mergeConflict([item('a')], [item('a', 'Local', 9)], [item('a', 'Remote', 10)], (name) => names.push(name));
  assert.deepEqual(names, ['Local']);
  mergeConflict([item('a')], [item('a', 'Local')], [item('a')], (name) => names.push(name));
  assert.equal(names.length, 1);
});
test('names lose control characters and split emoji, which the database cannot store', () => {
  const read = (name: string) =>
    validateSnapshot({ revision: 0, entries: [{ ...item('a'), name }] }).entries[0]!.name;
  assert.equal(read('a\u0000b\ud83d'), 'ab');
  assert.equal(read('ok 😀 漢字'), 'ok 😀 漢字');
  assert.throws(() => read('\u0000'));
});
/** Runs with this as `navigator.locks`; undefined is a browser without Web Locks. */
async function withLocks(locks: unknown, run: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true });
  try {
    await run();
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
}
test('tabs take turns to sync, and a tab without Web Locks or refused one goes ahead', async () => {
  const held: string[] = [];
  const working = {
    request: async (name: string, _options: unknown, run: () => Promise<void>) => {
      held.push(name);
      await run();
      held.pop();
    },
  };
  await withLocks(working, async () => {
    const end = await syncTurn(account);
    assert.deepEqual(held, ['delli-sync.' + account]);
    end();
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(held, []);
  });
  await withLocks(undefined, async () => (await syncTurn(account))());
  const refusing = { request: () => Promise.reject(Error('SecurityError')) };
  await withLocks(refusing, async () => (await syncTurn(account))());
});
test('a tab stuck in its turn is taken over after the wait, not waited for again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: LockOptions[] = [];
  const stuck = {
    request: (_name: string, options: LockOptions, run: () => Promise<void>) => {
      asked.push(options);
      if (options.steal) return run();
      return new Promise((_, reject) =>
        options.signal!.addEventListener('abort', () => reject(Error('AbortError'))),
      );
    },
  };
  await withLocks(stuck, async () => {
    const turn = syncTurn(account);
    t.mock.timers.tick(LOCK_WAIT_MS - 1);
    assert.equal(asked.length, 1);
    t.mock.timers.tick(1);
    (await turn)();
    assert.equal(asked[1]?.steal, true);
  });
});
test('only a newer revision with nothing left to send counts as synced by another tab', () => {
  const queue = (revision: number, base: CloudEntry[], entries: CloudEntry[]) => ({
    base: { revision, entries: base },
    entries,
    history: [],
  });
  const before = queue(3, [item('a')], [item('a', 'edited')]);
  assert.equal(syncedElsewhere(before, queue(4, [item('a', 'edited')], [item('a', 'edited')])), true);
  assert.equal(syncedElsewhere(before, queue(4, [item('a')], [item('a', 'edited')])), false);
  // The edit was undone while its save may be on the server, or the queue was reset by a recovery.
  assert.equal(syncedElsewhere(before, queue(3, [item('a')], [item('a')])), false);
  assert.equal(syncedElsewhere(before, queue(0, [], [])), false);
  assert.equal(syncedElsewhere(null, queue(4, [], [])), false);
  assert.equal(syncedElsewhere(before, null), false);
});
test('a sync result written over an unseen edit gets that edit back, and nothing else', () => {
  const queue = (revision: number, base: CloudEntry[], entries: CloudEntry[]) => ({
    base: { revision, entries: base },
    entries,
    history: [],
  });
  const base = [item('a'), item('b'), item('c')];
  const mine = queue(3, base, [item('a', 'edited'), item('b'), item('new')]);
  // The other tab only knew about its own edit of b.
  const result = [item('a'), item('b', 'theirs'), item('c')];
  const restored = restoreOverwritten(mine, queue(4, result, result));
  assert.deepEqual(
    restored.entries.map((e) => e.name),
    ['edited', 'theirs', 'new'],
  );
  assert.deepEqual(restored.base, { revision: 4, entries: result });
  // It saw the edit and settled it, or another device changed the same favorite.
  for (const seen of [mine.entries, [item('a', 'remote'), item('b'), item('new'), item('copy', 'edited')]]) {
    const incoming = queue(4, seen, seen);
    assert.equal(restoreOverwritten(mine, incoming), incoming);
  }
  // Without a newer revision it is an edit made in the other tab, such as undoing this one.
  const undone = queue(3, base, base);
  assert.equal(restoreOverwritten(mine, undone), undone);
});
test('concurrent local writes preserve different edits but a later undo wins', () => {
  const base = { revision: 3, entries: [item('a'), item('b')] };
  const mine = { base, history: [], entries: [item('a', 'first'), item('b')], versions: { a: 1 } };
  const other = { base, history: [], entries: [item('a'), item('b', 'second')], versions: { b: 1 } };
  const combined = restoreOverwritten(mine, other);
  assert.deepEqual(
    combined.entries.map((e) => e.name),
    ['first', 'second'],
  );
  const undo = { ...other, versions: { a: 2, b: 1 } };
  assert.equal(restoreOverwritten(mine, undo), undo);
});
test('an unrelated edit cannot revive an undo, even after 129 changes or a stale write', () => {
  const base = { revision: 3, entries: [item('a'), item('b')] };
  const initial = { base, entries: base.entries, history: [] };
  const edited = localEdit(initial, [item('a', 'first'), item('b')]);
  const undone = localEdit(edited, base.entries);
  let other = edited;
  for (let n = 0; n < 129; n++) other = localEdit(other, [item('a', 'first'), item('b', String(n))]);
  for (const [left, right] of [
    [undone, other],
    [other, undone],
  ] as const) {
    const merged = restoreOverwritten(left, right);
    assert.deepEqual(
      merged.entries.map((e) => e.name),
      ['a', '128'],
    );
    assert.deepEqual(merged.versions, { a: 2, b: 129 });
  }
  const advanced = { ...undone, base: { ...base, revision: 4 } };
  assert.deepEqual(
    restoreOverwritten(advanced, other).entries.map((e) => e.name),
    ['a', '128'],
  );
});
test('concurrent deletion and addition survive and a second merge is stable', () => {
  const base = { revision: 1, entries: [item('a'), item('b')] };
  const q = { base, entries: base.entries, history: [] };
  const del = localEdit(q, [item('b')]);
  const add = localEdit(q, [...q.entries, item('c')]);
  const merged = restoreOverwritten(del, add);
  assert.deepEqual(
    merged.entries.map((e) => e.name),
    ['b', 'c'],
  );
  assert.equal(restoreOverwritten(del, merged), merged);
});
test('a late acknowledgement cannot revive an undo, and a distinct server edit advances its counter', () => {
  const base = { revision: 3, entries: [item('a')] };
  const edited = localEdit({ base, entries: base.entries, history: [] }, [item('a', 'sent')]);
  const undo = localEdit(edited, base.entries);
  const reply = { ...edited, base: { revision: 4, entries: edited.entries } };
  for (const [a, b] of [
    [undo, reply],
    [reply, undo],
  ] as const) {
    const merged = restoreOverwritten(a, b);
    assert.deepEqual(merged.entries, base.entries);
    assert.equal(merged.base.revision, 4);
  }
  const remote = [item('a', 'remote')];
  const changed = { ...localEdit(edited, remote), base: { revision: 4, entries: remote } };
  assert.equal(restoreOverwritten(undo, changed), changed);
});

test('delayed GET and save responses cannot roll back an acknowledged edit or advance its counter', () => {
  const old = { revision: 4, entries: [item('a')] };
  const latest = { revision: 5, entries: [item('a', 'saved')] };
  const q = { base: latest, entries: latest.entries, versions: { a: 1 }, history: [] };
  for (const base of [old.entries, latest.entries]) assert.equal(applyReply(q, old, base), q);
  const pending = localEdit(q, [item('a', 'pending')]);
  assert.equal(applyReply(pending, old, old.entries), pending);
});

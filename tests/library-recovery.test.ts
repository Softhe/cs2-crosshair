import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/model';
import {
  discardOriginals,
  guestBlocked,
  loadLibrary,
  originals,
  replaceBlockedGuest,
  setAside,
} from '../src/library-recovery';
import {
  mergeConflict,
  persistGuest,
  queueKey,
  restoreQueue,
  salvageQueue,
  storedGuest,
  UnreadableQueueError,
} from '../src/library-sync';

const KEY = 'delli.v3.library';
const COPY = 'delli.v3.library-unreadable';
const account = '76561198000000001';
const entry = (id: string, extra: object = {}) => ({
  id,
  name: id.toUpperCase(),
  alias: '',
  favorite: true,
  date: '',
  settings: defaults,
  ...extra,
});
const cloud = (id: string, length = 8) => ({
  id,
  name: id,
  settings: { ...defaults, cl_crosshair_length: length },
});
/** Run with a storage holding `seed`; `full` refuses new keys, as a full quota does, but allows replacing. */
function withStorage(
  seed: Record<string, string>,
  run: (store: Map<string, string>, quota: { full: boolean }) => void,
) {
  const store = new Map(Object.entries(seed)),
    quota = { full: false };
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (quota.full && !store.has(key)) throw Error('Quota');
        store.set(key, value);
      },
      removeItem: (key: string) => store.delete(key),
    },
  });
  try {
    run(store, quota);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

const damaged = {
  'malformed JSON': ['[broken', 0],
  'a rejected alias': [JSON.stringify([entry('a', { alias: 'exec' })]), 1],
  'an unreadable entry': [JSON.stringify([entry('a'), null]), 1],
} as const;
for (const [name, [raw, readable]] of Object.entries(damaged)) {
  test(`${name}: the exact original is kept before the readable part replaces it`, () =>
    withStorage({ [KEY]: raw }, (store) => {
      assert.equal(loadLibrary().length, readable);
      assert.equal(store.get(COPY), raw);
      persistGuest([]);
      assert.equal(store.get(COPY), raw);
    }));
  test(`${name}: without room for a copy nothing replaces the original until the user agrees`, () =>
    withStorage({ [KEY]: raw }, (store, quota) => {
      quota.full = true;
      const entries = loadLibrary();
      assert.equal(entries.length, readable);
      assert.equal(guestBlocked(), raw);
      assert.throws(() => persistGuest([]), /could not be saved/);
      assert.equal(store.get(KEY), raw);
      assert.equal(replaceBlockedGuest(), true);
      assert.equal(guestBlocked(), null);
      assert.deepEqual(JSON.parse(store.get(KEY)!), entries);
      persistGuest([]);
    }));
}
test('a blocked library recovers by itself once there is room for the copy', () =>
  withStorage({ [KEY]: '[broken' }, (store, quota) => {
    quota.full = true;
    loadLibrary();
    quota.full = false;
    storedGuest([]);
    assert.equal(guestBlocked(), null);
    assert.equal(store.get(COPY), '[broken');
  }));

for (const full of [false, true])
  test(`repaired IDs survive rereading, editing and reloading, storage full=${full}`, () => {
    const { id: _, ...missing } = entry('c');
    const raw = JSON.stringify([entry('a'), entry('a', { name: 'B' }), missing, null]);
    withStorage({ [KEY]: raw }, (store, quota) => {
      quota.full = full;
      const first = loadLibrary();
      assert.equal(new Set(first.map((e) => e.id)).size, 3);
      assert.deepEqual(storedGuest([]), first);
      if (full) replaceBlockedGuest();
      persistGuest(storedGuest([]).filter((e) => e.id !== first[1]!.id));
      assert.deepEqual(
        loadLibrary().map((e) => e.name),
        ['A', 'C'],
      );
      assert.deepEqual(
        JSON.parse(store.get(KEY)!).map((e: { id: string }) => e.id),
        [first[0]!.id, first[2]!.id],
      );
    });
  });
test('a readable library with a missing ID keeps the ID it was given and needs no copy', () => {
  const { id: _, ...missing } = entry('a');
  withStorage({ [KEY]: JSON.stringify([missing]) }, (store) => {
    const [first] = loadLibrary();
    assert.equal(JSON.parse(store.get(KEY)!)[0].id, first!.id);
    assert.equal(store.has(COPY), false);
  });
});
test('a later original never overwrites an earlier one, and discarding removes them all', () =>
  withStorage({}, () => {
    assert.equal(setAside('library', 'one'), true);
    assert.equal(setAside('library', 'two'), true);
    assert.equal(setAside('library', 'one'), true);
    assert.deepEqual(originals('library'), ['one', 'two']);
    for (let i = 3; i <= 9; i++) assert.equal(setAside('library', String(i)), true);
    assert.equal(setAside('library', 'ten'), false);
    discardOriginals('library');
    assert.deepEqual(originals('library'), []);
  }));

const queueStore = 'delli.v3.' + queueKey(account);
test('a damaged queue is reported and left alone, including malformed JSON', () => {
  const partly = JSON.stringify({
    base: { revision: 3, entries: [cloud('same'), cloud('edited')] },
    entries: [cloud('same'), cloud('edited', 9), cloud('added'), { id: 'bad' }],
    history: [],
  });
  for (const [raw, readable] of [
    ['{broken', 0],
    [partly, 2],
  ] as const)
    withStorage({ [queueStore]: raw }, (store) => {
      assert.throws(
        () => restoreQueue(account),
        (error) =>
          error instanceof UnreadableQueueError &&
          error.damaged.readable === readable &&
          error.damaged.raw === raw &&
          error.damaged.kept,
      );
      assert.equal(store.get(queueStore), raw);
    });
});
test('recovering a damaged queue only adds to the account library', () => {
  const queue = salvageQueue(
    JSON.stringify({
      base: { revision: 3, entries: [cloud('same'), cloud('edited'), cloud('removed')] },
      entries: [cloud('same'), cloud('edited', 9), cloud('added'), { id: 'bad' }],
    }),
  );
  // Meanwhile "same" was removed on another device; it was no pending change here, so it stays removed.
  const server = [cloud('edited'), cloud('removed')];
  const merged = mergeConflict(queue.base.entries, queue.entries, server);
  for (const kept of server) assert.ok(merged.some((e) => e.id === kept.id));
  assert.deepEqual(
    merged.map((e) => [e.name, e.settings.cl_crosshair_length]),
    [
      ['edited', 8],
      ['edited', 9],
      ['added', 8],
      ['removed', 8],
    ],
  );
});
test('damaged history in a readable queue is copied, repaired once and does not stop sync', () => {
  const recent = entry('h', { favorite: false });
  const raw = JSON.stringify({
    base: { revision: 1, entries: [] },
    entries: [cloud('a')],
    history: [recent, { ...recent, name: 'Twin' }, null],
  });
  withStorage({ [queueStore]: raw }, (store) => {
    const first = restoreQueue(account)!;
    assert.equal(first.history.length, 2);
    assert.deepEqual(restoreQueue(account), first);
    assert.deepEqual(JSON.parse(store.get(queueStore)!), first);
    assert.equal(store.get(queueStore + '-unreadable'), raw);
  });
});

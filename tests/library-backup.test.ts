import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  backupFile,
  backupMergeMessage,
  mergeBackup,
  mergeBackupDetails,
  parseBackup,
} from '../src/library-backup';
import { defaults } from '../src/model';
import type { Saved } from '../src/storage';

const entry = (id: string, favorite: boolean, gap: number, name = id): Saved => ({
  id,
  name,
  alias: '',
  favorite,
  date: '2026-11-01T00:00:00.000Z',
  settings: { ...defaults, cl_crosshair_gap: gap },
});

test('a backup round trips through the file format', () => {
  const library = [entry('a', true, 1), entry('b', false, 2)];
  assert.deepEqual(parseBackup(backupFile(library)), library);
});

test('parseBackup rejects other versions and oversized libraries', () => {
  assert.throws(() => parseBackup(JSON.stringify({ version: 2, entries: [] })), /Unsupported backup version/);
  const tooMany = Array.from({ length: 51 }, (_, i) => entry(`f${i}`, true, i % 100));
  assert.throws(
    () => parseBackup(JSON.stringify({ version: 1, entries: tooMany })),
    /exceeds library limits/,
  );
  assert.throws(() => parseBackup('not json'));
});

test('mergeBackup keeps existing entries, skips duplicates and renames clashing ids', () => {
  const library = [entry('a', true, 1, 'Mine')];
  const merged = mergeBackup(library, [
    entry('x', true, 1, 'Theirs'),
    entry('a', true, 5, 'Clash'),
    entry('r', false, 1),
  ]);
  assert.deepEqual(
    merged.map((item) => item.name),
    ['Mine', 'Clash', 'r'],
    'same settings as a favorite is skipped; history is separate',
  );
  assert.equal(merged[0]!.id, 'a');
  assert.notEqual(merged[1]!.id, 'a', 'a clashing id gets a fresh one');
  assert.equal(new Set(merged.map((item) => item.id)).size, merged.length);
});

test('mergeBackup never removes existing entries, even favorites with identical settings', () => {
  const library = [
    entry('a', true, 1, 'Mine'),
    entry('b', true, 1, 'Same settings, other name'),
    entry('r', false, 1),
  ];
  assert.deepEqual(mergeBackup(library, []), library);
  assert.deepEqual(
    mergeBackup(library, [entry('x', true, 1, 'Theirs'), entry('y', true, 2, 'New')]).map(
      (item) => item.name,
    ),
    ['Mine', 'Same settings, other name', 'New', 'r'],
  );
});

test('a restore reports what it added, skipped as duplicates and left out at the limits', () => {
  const full = Array.from({ length: 50 }, (_, i) => entry(`f${i}`, true, i));
  const atLimit = mergeBackupDetails(full, [entry('new', true, 60), entry('dup', true, 3)]);
  assert.equal(atLimit.library.length, 50);
  assert.deepEqual([atLimit.added, atLimit.duplicates, atLimit.overLimit], [0, 1, 1]);
  assert.equal(backupMergeMessage(atLimit).tone, 'warning');
  assert.match(backupMergeMessage(atLimit).text, /0 entries added, 1 already saved\. 1 entry did not fit/);

  const some = mergeBackupDetails([entry('a', true, 1)], [entry('b', true, 2), entry('c', true, 1)]);
  assert.deepEqual([some.added, some.duplicates, some.overLimit], [1, 1, 0]);
  assert.deepEqual(backupMergeMessage(some), {
    text: 'Backup merged: 1 entry added, 1 already saved.',
    tone: 'success',
  });

  assert.equal(
    backupMergeMessage(mergeBackupDetails([entry('a', true, 1)], [entry('b', true, 1)])).tone,
    'info',
  );
});

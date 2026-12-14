import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, write } from '../src/storage';
test('the latest failed write wins over stale or missing storage until persistence recovers', () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let stored: string | null = '1',
    blocked = true;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => stored,
      setItem: (_: string, value: string) => {
        if (blocked) throw Error('Quota');
        stored = value;
      },
    },
  });
  try {
    assert.equal(write('test-fallback', 2), false);
    assert.equal(read('test-fallback', 0), 2);
    stored = null;
    assert.equal(read('test-fallback', 0), 2);
    blocked = false;
    assert.equal(write('test-fallback', 3), true);
    assert.equal(read('test-fallback', 0), 3);
    stored = '4';
    assert.equal(read('test-fallback', 0), 4);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

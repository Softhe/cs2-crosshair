import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, type Options } from '../server/app.ts';
import { createSqliteStore } from '../server/sqlite-store.ts';
import { defaults } from '../src/model.ts';

const origin = 'http://127.0.0.1:4181';
async function withServer(options: Options, run: (base: string) => Promise<void>) {
  const server = createApp({ origin, ...options });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
const id = 'a'.repeat(64);
const headers = {
  Cookie: 'delli_session=' + id,
  Origin: origin,
  'X-CSRF-Token': 'c',
  'Content-Type': 'application/json',
};
async function signedInStore() {
  const store = createSqliteStore(':memory:');
  await store.addSession({
    id: createHash('sha256').update(id).digest('hex'),
    owner: '76561198000000001',
    csrf: 'c',
    expires: Date.now() + 86400000 * 30,
  });
  return store;
}

test('names are stored without characters the database rejects', async () => {
  await withServer({ store: await signedInStore() }, async (base) => {
    const put = (name: string) =>
      fetch(base + '/api/library', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: 0, entries: [{ id: 'a', name, settings: defaults }] }),
      });
    assert.equal((await put('\u0000')).status, 400);
    assert.equal((await (await put('a\u0000b')).json()).entries[0].name, 'ab');
  });
});

test('malformed input is a 400 and is not logged; a fault here is a logged 500', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  await withServer({ store: await signedInStore() }, async (base) => {
    for (const body of ['{', 'null', '{"revision":0,"entries":[null]}'])
      assert.equal((await fetch(base + '/api/library', { method: 'PUT', headers, body })).status, 400, body);
    assert.equal(
      (await fetch(base + '/api/preferences', { method: 'PUT', headers, body: 'null' })).status,
      400,
    );
    assert.equal((await fetch(base + '/%zz')).status, 400);
    assert.equal(logged.mock.callCount(), 0);
  });
  await withServer(
    {
      store: await signedInStore(),
      now: () => {
        throw new TypeError('bug');
      },
    },
    async (base) => assert.equal((await fetch(base + '/api/session')).status, 500),
  );
  assert.equal(logged.mock.callCount(), 1);
});

test('an unreachable Steam is not reported as a server fault', async () => {
  const store = await signedInStore();
  await withServer(
    {
      store,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    },
    async (base) => {
      const start = await fetch(base + '/api/auth/steam', { redirect: 'manual' });
      const callback = new URL(new URL(start.headers.get('location')!).searchParams.get('openid.return_to')!);
      const identity = 'https://steamcommunity.com/openid/id/76561198000000001';
      for (const [key, value] of Object.entries({
        ns: 'http://specs.openid.net/auth/2.0',
        mode: 'id_res',
        op_endpoint: 'https://steamcommunity.com/openid/login',
        identity,
        claimed_id: identity,
        return_to: callback.href,
        response_nonce: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') + 'x',
        assoc_handle: 'test',
        signed: 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
        sig: 'test',
      }))
        callback.searchParams.set('openid.' + key, value);
      const response = await fetch(base + callback.pathname + callback.search, {
        redirect: 'manual',
        headers: { Cookie: start.headers.getSetCookie()[0]!.split(';')[0]! },
      });
      assert.equal(response.status, 400);
    },
  );
});

test('a visitor without a session does not trigger database cleanup', async () => {
  const store = await signedInStore();
  let cleanups = 0;
  store.cleanup = async () => void cleanups++;
  await withServer({ store }, async (base) => {
    await fetch(base + '/api/session');
    assert.equal(cleanups, 0);
    await fetch(base + '/api/session', { headers });
    assert.equal(cleanups, 1);
  });
});

test('only existing hashed assets are cached for good', async () => {
  const dist = mkdtempSync(join(tmpdir(), 'delli-dist-'));
  try {
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), 'home');
    writeFileSync(join(dist, 'assets', 'index-abc.js'), '1');
    await withServer({ store: await signedInStore(), distPath: dist }, async (base) => {
      const cache = async (path: string) => {
        const response = await fetch(base + path);
        await response.text();
        return response.headers.get('cache-control');
      };
      assert.match((await cache('/assets/index-abc.js'))!, /immutable/);
      assert.equal(await cache('/assets/gone.js'), null);
      assert.equal(await cache('/'), 'no-cache');
    });
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

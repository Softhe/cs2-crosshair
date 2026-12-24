import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, createHandler } from '../server/app.ts';
import { createSqliteStore } from '../server/sqlite-store.ts';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { defaults } from '../src/model.ts';

test('Steam returns to the originating view and rejects destination tampering', async () => {
  let verificationCalls = 0,
    clock = Date.now();
  const server = createApp({
    databasePath: ':memory:',
    now: () => clock,
    fetch: async () => {
      verificationCalls++;
      return new Response('is_valid:true\n');
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const request = (path: string, init: RequestInit = {}) =>
    fetch(base + path, { ...init, redirect: 'manual' });
  async function start(destination: string) {
    const response = await request('/api/auth/steam?returnTo=' + encodeURIComponent(destination));
    assert.equal(response.status, 302);
    const provider = new URL(response.headers.get('location')!);
    return {
      callback: new URL(provider.searchParams.get('openid.return_to')!),
      cookie: response.headers.getSetCookie()[0]!.split(';')[0]!,
    };
  }
  function proof(callback: URL) {
    const returnTo = callback.href,
      identity = 'https://steamcommunity.com/openid/id/76561198000000001';
    for (const [key, value] of Object.entries({
      ns: 'http://specs.openid.net/auth/2.0',
      mode: 'id_res',
      op_endpoint: 'https://steamcommunity.com/openid/login',
      identity,
      claimed_id: identity,
      return_to: returnTo,
      response_nonce: new Date().toISOString().slice(0, 19) + 'Z' + Math.random(),
      assoc_handle: 'test',
      signed: 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
      sig: 'test',
    }))
      callback.searchParams.set('openid.' + key, value);
  }
  try {
    for (const destination of ['/', '/?view=library', '/?view=pros']) {
      const { callback, cookie } = await start(destination);
      proof(callback);
      const response = await request(callback.pathname + callback.search, {
        headers: { Cookie: cookie, Accept: 'text/html' },
      });
      assert.equal(response.status, 302);
      assert.equal(response.headers.get('location'), destination);
      assert.ok(response.headers.getSetCookie().some((value) => value.startsWith('delli_session=')));
      const replay = await request(callback.pathname + callback.search, { headers: { Cookie: cookie } });
      assert.equal(replay.status, 400);
    }
    for (const destination of ['/', '/?view=library', '/?view=pros']) {
      const { callback, cookie } = await start(destination);
      callback.searchParams.set('openid.mode', 'cancel');
      const response = await request(callback.pathname + callback.search, {
        headers: { Cookie: cookie, Accept: 'text/html' },
      });
      assert.equal(response.status, 302);
      assert.equal(
        response.headers.get('location'),
        destination === '/' ? '/?steam=failed' : destination + '&steam=failed',
      );
      assert.ok(response.headers.getSetCookie().some((value) => value.startsWith('delli_auth_state=;')));
      assert.ok(!response.headers.getSetCookie().some((value) => value.startsWith('delli_session=')));
    }
    for (const destination of [
      'https://attacker.invalid/',
      '//attacker.invalid/',
      '/\\attacker.invalid/',
      '/api/session',
      '/?view=library&redirect=https://attacker.invalid',
      '/?view=editor',
      '/?layout=combined',
    ]) {
      const { callback } = await start(destination);
      assert.equal(callback.searchParams.get('returnTo'), '/');
    }
    const tampered = await start('/');
    tampered.callback.searchParams.set('returnTo', '/?view=library');
    proof(tampered.callback);
    const before = verificationCalls;
    assert.equal(
      (
        await request(tampered.callback.pathname + tampered.callback.search, {
          headers: { Cookie: tampered.cookie },
        })
      ).status,
      400,
    );
    assert.equal(verificationCalls, before);
    const duplicated = await start('/?view=library');
    proof(duplicated.callback);
    duplicated.callback.searchParams.append('returnTo', '/');
    assert.equal(
      (
        await request(duplicated.callback.pathname + duplicated.callback.search, {
          headers: { Cookie: duplicated.cookie },
        })
      ).status,
      400,
    );
    const externalFailure = await request(
      '/api/auth/steam/callback?returnTo=https%3A%2F%2Fattacker.invalid',
      { headers: { Accept: 'text/html' } },
    );
    assert.equal(externalFailure.headers.get('location'), '/?steam=failed');
    const expired = await start('/?view=library');
    proof(expired.callback);
    clock += 600001;
    const expiredResponse = await request(expired.callback.pathname + expired.callback.search, {
      headers: { Cookie: expired.cookie, Accept: 'text/html' },
    });
    assert.equal(expiredResponse.headers.get('location'), '/?view=library&steam=failed');
    assert.ok(!expiredResponse.headers.getSetCookie().some((value) => value.startsWith('delli_session=')));
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('Steam verification, private favorites, conflict, CSRF, validation and logout', async () => {
  let accepted = true,
    verificationCalls = 0;
  const server = createApp({
    databasePath: ':memory:',
    fetch: async () => {
      verificationCalls++;
      return new Response(`is_valid:${accepted}\n`);
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path: string, init: RequestInit = {}) =>
    fetch(base + path, { ...init, redirect: 'manual' });
  async function login(steamId: string, change?: (params: URLSearchParams) => void) {
    const start = await request('/api/auth/steam');
    const redirect = new URL(start.headers.get('location')!);
    const returnTo = redirect.searchParams.get('openid.return_to')!;
    const callback = new URL(returnTo);
    const params = callback.searchParams;
    const identity = `https://steamcommunity.com/openid/id/${steamId}`;
    for (const [key, value] of Object.entries({
      ns: 'http://specs.openid.net/auth/2.0',
      mode: 'id_res',
      op_endpoint: 'https://steamcommunity.com/openid/login',
      identity,
      claimed_id: identity,
      return_to: returnTo,
      response_nonce: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') + Math.random(),
      assoc_handle: 'test',
      signed: 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
      sig: 'test',
    }))
      params.set('openid.' + key, value);
    change?.(params);
    const response = await request(callback.pathname + callback.search, {
      headers: { Cookie: start.headers.getSetCookie()[0]!.split(';')[0]! },
    });
    return {
      response,
      cookie:
        response.headers
          .getSetCookie()
          .find((value) => value.startsWith('delli_session='))
          ?.split(';')[0] ?? '',
    };
  }
  try {
    assert.deepEqual(await (await request('/api/session')).json(), { user: null });
    assert.equal((await request('/api/library')).status, 401);
    const browserFailure = await request('/api/auth/steam/callback', { headers: { Accept: 'text/html' } });
    assert.equal(browserFailure.status, 302);
    assert.equal(browserFailure.headers.get('location'), '/?steam=failed');
    assert.equal(
      (await login('76561198000000001', (p) => p.set('openid.op_endpoint', 'https://attacker.invalid')))
        .response.status,
      400,
    );
    assert.equal(verificationCalls, 0);
    assert.equal(
      (await login('76561198000000001', (p) => p.set('openid.signed', 'identity'))).response.status,
      400,
    );
    assert.equal(
      (await login('76561198000000001', (p) => p.set('openid.return_to', 'https://attacker.invalid')))
        .response.status,
      400,
    );
    assert.equal(
      (await login('76561198000000001', (p) => p.set('openid.response_nonce', '2000-01-01T00:00:00Zold')))
        .response.status,
      400,
    );
    assert.equal((await login('76561198000000001', (p) => p.set('state', 'wrong'))).response.status, 400);
    const repeatedNonce = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') + 'replay';
    assert.equal(
      (await login('76561198000000003', (p) => p.set('openid.response_nonce', repeatedNonce))).response
        .status,
      302,
    );
    assert.equal(
      (await login('76561198000000003', (p) => p.set('openid.response_nonce', repeatedNonce))).response
        .status,
      400,
    );
    accepted = false;
    assert.equal((await login('76561198000000001')).response.status, 400);
    accepted = true;
    const a = await login('76561198000000001'),
      b = await login('76561198000000002');
    assert.equal(a.response.status, 302);
    assert.equal(a.response.headers.get('location'), '/');
    assert.ok(a.cookie);
    const session = await (await request('/api/session', { headers: { Cookie: a.cookie } })).json();
    assert.equal(session.user.steamId, '76561198000000001');
    const headers = {
      Cookie: a.cookie,
      Origin: 'http://127.0.0.1:4181',
      'X-CSRF-Token': session.csrfToken,
      'Content-Type': 'application/json',
    };
    const entry = {
      id: 'stable-id',
      name: 'Green',
      settings: defaults,
      alias: 'private_local_alias',
      favorite: true,
      date: new Date().toISOString(),
    };
    const put = (revision: number, entries: unknown[]) =>
      request('/api/library', { method: 'PUT', headers, body: JSON.stringify({ revision, entries }) });
    assert.equal(
      (
        await request('/api/library', {
          method: 'PUT',
          headers: { ...headers, Origin: 'https://attacker.invalid' },
          body: '{}',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request('/api/library', {
          method: 'PUT',
          headers: { ...headers, 'X-CSRF-Token': 'wrong' },
          body: '{}',
        })
      ).status,
      403,
    );
    const saved = await (await put(0, [entry])).json();
    assert.equal(saved.revision, 1);
    assert.equal(saved.entries[0].id, entry.id);
    assert.deepEqual(Object.keys(saved.entries[0]).sort(), ['id', 'name', 'settings']);
    const bSession = await (await request('/api/session', { headers: { Cookie: b.cookie } })).json();
    assert.deepEqual(
      await (
        await request('/api/library', { headers: { Cookie: b.cookie, 'X-CSRF-Token': session.csrfToken } })
      ).json(),
      { revision: 0, entries: [] },
    );
    assert.deepEqual(await (await request('/api/library', { headers: { Cookie: b.cookie } })).json(), {
      revision: 0,
      entries: [],
    });
    assert.deepEqual(
      await (
        await request('/api/library', { headers: { Cookie: b.cookie, 'X-CSRF-Token': bSession.csrfToken } })
      ).json(),
      { revision: 0, entries: [] },
    );
    const conflict = await put(0, []);
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), saved);
    assert.equal((await put(1, [{ ...entry, name: 'x'.repeat(81) }])).status, 400);
    assert.equal((await put(1, [{ ...entry, settings: { cl_crosshair_length: 999 } }])).status, 400);
    assert.equal((await put(1, [entry, entry])).status, 400);
    assert.equal((await put(1, [{ ...entry, favorite: false }])).status, 400);
    assert.equal(
      (
        await put(
          1,
          Array.from({ length: 51 }, (_, i) => ({ ...entry, id: 'id' + i })),
        )
      ).status,
      400,
    );
    assert.equal((await request('/api/auth/logout', { method: 'POST', headers })).status, 200);
    assert.deepEqual(await (await request('/api/session', { headers: { Cookie: a.cookie } })).json(), {
      user: null,
    });
    assert.equal((await request('/api/library', { headers: { Cookie: a.cookie } })).status, 401);
    const again = await login('76561198000000001');
    const againSession = await (await request('/api/session', { headers: { Cookie: again.cookie } })).json();
    assert.deepEqual(
      await (
        await request('/api/library', {
          headers: { Cookie: again.cookie, 'X-CSRF-Token': againSession.csrfToken },
        })
      ).json(),
      saved,
    );
    const minimal = await request('/api/library', {
      method: 'PUT',
      headers: { ...headers, Cookie: again.cookie, 'X-CSRF-Token': againSession.csrfToken },
      body: JSON.stringify({
        revision: 1,
        entries: [{ id: 'minimal-id', name: 'Minimal', settings: defaults }],
      }),
    });
    assert.equal(minimal.status, 200);
    // A multi-byte character split across request chunks must survive decoding.
    const bytes = Buffer.from(
        JSON.stringify({
          revision: 2,
          entries: [{ id: 'wide-id', name: '漢字 crosshair', settings: defaults }],
        }),
      ),
      cut = bytes.indexOf(Buffer.from('漢')) + 1;
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(bytes.subarray(0, cut));
        await new Promise((resolve) => setTimeout(resolve, 50));
        controller.enqueue(bytes.subarray(cut));
        controller.close();
      },
    });
    const wide = await request('/api/library', {
      method: 'PUT',
      headers: { ...headers, Cookie: again.cookie, 'X-CSRF-Token': againSession.csrfToken },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    assert.equal(wide.status, 200);
    assert.equal((await wide.json()).entries[0].name, '漢字 crosshair');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('preview preferences are private to the account, CSRF-protected and validated', async () => {
  const store = createSqliteStore(':memory:'),
    t = Date.now();
  for (const owner of ['account-a', 'account-b'])
    await store.addSession({
      id: createHash('sha256')
        .update(owner + '-session')
        .digest('hex'),
      owner,
      csrf: owner + '-csrf',
      expires: t + 3600000,
    });
  const server = createServer(createHandler({ store, now: () => t }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = (owner: string) => ({
    Cookie: `delli_session=${owner}-session`,
    Origin: 'http://127.0.0.1:4181',
    'X-CSRF-Token': owner + '-csrf',
    'Content-Type': 'application/json',
  });
  let revision = 0;
  const put = (preferences: unknown, init: Record<string, string> = headers('account-a')) =>
    fetch(base + '/api/preferences', {
      method: 'PUT',
      headers: init,
      body: JSON.stringify({ preferences, revision }),
    });
  const view = { enabled: true, width: 1280, height: 960, stretched: true };
  try {
    assert.equal((await fetch(base + '/api/preferences')).status, 401);
    assert.deepEqual(
      await (await fetch(base + '/api/preferences', { headers: headers('account-a') })).json(),
      { preferences: null, revision: 0 },
    );
    assert.equal(
      (await put({ gameView: view }, { ...headers('account-a'), 'X-CSRF-Token': 'wrong' })).status,
      403,
    );
    for (const bad of [
      null,
      {},
      { gameView: { ...view, width: 12 } },
      { gameView: { ...view, height: 960.5 } },
      { gameView: { ...view, stretched: 'yes' } },
      { gameView: { ...view, enabled: 1 } },
    ])
      assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
    const saved = await put({ gameView: view, extra: 'dropped' });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { preferences: { gameView: view }, revision: t });
    assert.deepEqual(
      await (await fetch(base + '/api/preferences', { headers: headers('account-a') })).json(),
      { preferences: { gameView: view }, revision: t },
    );
    assert.deepEqual(
      await (await fetch(base + '/api/preferences', { headers: headers('account-b') })).json(),
      { preferences: null, revision: 0 },
    );
    assert.equal((await put({ gameView: { ...view, stretched: false } })).status, 409);
    revision = t;
    assert.equal((await put({ gameView: { ...view, stretched: false } })).status, 200);
    assert.equal((await put({ gameView: view })).status, 409);
    assert.equal(
      (await (await fetch(base + '/api/preferences', { headers: headers('account-a') })).json()).preferences
        .gameView.stretched,
      false,
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    store.close();
  }
});

test('Steam sign-in started on another host name moves to the configured origin first', async () => {
  const server = createApp({ databasePath: ':memory:', origin: 'https://delli.example' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const { request: send } = await import('node:http');
  const get = (host: string) =>
    new Promise<{ status: number; location: string; cookie: string[] }>((resolve, reject) => {
      send(
        { host: '127.0.0.1', port, path: '/api/auth/steam?returnTo=%2Flibrary', headers: { Host: host } },
        (response) => {
          response.resume();
          resolve({
            status: response.statusCode!,
            location: response.headers.location ?? '',
            cookie: response.headers['set-cookie'] ?? [],
          });
        },
      )
        .on('error', reject)
        .end();
    });
  try {
    const alias = await get('delli-git-branch.vercel.app');
    assert.equal(alias.status, 302);
    assert.equal(alias.location, 'https://delli.example/api/auth/steam?returnTo=%2Flibrary');
    assert.deepEqual(alias.cookie, []);
    const canonical = await get('delli.example');
    assert.equal(canonical.status, 302);
    assert.match(canonical.location, /^https:\/\/steamcommunity\.com\/openid\/login\?/);
    assert.match(canonical.cookie[0]!, /^delli_auth_state=/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

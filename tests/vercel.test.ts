import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deploymentOrigin } from '../api/[...path].ts';
import { hashedAssetCache, securityHeaders } from '../server/security-headers.ts';

test('deployment origin uses explicit configuration or the trusted Vercel deployment hostname', () => {
  assert.equal(
    deploymentOrigin({
      PUBLIC_ORIGIN: 'https://preview.example.com',
      VERCEL: '1',
      VERCEL_URL: 'ignored.vercel.app',
    }),
    'https://preview.example.com',
  );
  assert.equal(
    deploymentOrigin({ VERCEL: '1', VERCEL_URL: 'delli-preview-team.vercel.app' }),
    'https://delli-preview-team.vercel.app',
  );
  assert.equal(deploymentOrigin({ PUBLIC_ORIGIN: 'http://127.0.0.1:4180' }), 'http://127.0.0.1:4180');
  for (const env of [
    {},
    { PUBLIC_ORIGIN: 'https://example.com/' },
    { PUBLIC_ORIGIN: 'https://user:password@example.com' },
    { VERCEL: '1', PUBLIC_ORIGIN: 'http://example.com' },
    { VERCEL_URL: 'evil.example' },
    { VERCEL_URL: 'x.vercel.app/path' },
    { VERCEL_URL: 'x.vercel.app:443' },
  ])
    assert.throws(() => deploymentOrigin(env));
});

test('Vercel SPA fallback preserves code links and never captures account API routes', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.framework, 'vite');
  assert.equal(config.outputDirectory, 'dist');
  const fallback = new RegExp('^' + config.rewrites[0].source + '$');
  for (const path of ['/', '/custom', '/CSxkMfFVRUG6fRehdb2CvLNuajHopsuAQ5O38aVLPTTPHj', '/missing'])
    assert.equal(fallback.test(path), true, path);
  for (const path of [
    '/api',
    '/api/',
    '/api/session',
    '/api/auth/steam/callback',
    '/api/unknown',
    '/assets/ProsView-old.js',
  ])
    assert.equal(fallback.test(path), false, path);
  assert.equal(config.rewrites[0].destination, '/index.html');
});

test('Vercel serves the same security headers as the local server and vite preview', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.headers.length, 2);
  assert.deepEqual(config.headers[1], {
    source: '/assets/(.*)',
    headers: [{ key: 'Cache-Control', value: hashedAssetCache }],
  });
  assert.equal(config.headers[0].source, '/(.*)');
  const deployed = Object.fromEntries(
    config.headers[0].headers.map((h: { key: string; value: string }) => [h.key, h.value]),
  );
  assert.deepEqual(deployed, securityHeaders);
  assert.match(securityHeaders['Content-Security-Policy']!, /frame-ancestors 'none'/);
  assert.doesNotMatch(securityHeaders['Content-Security-Policy']!, /unsafe-inline|unsafe-eval/);
});

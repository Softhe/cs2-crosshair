import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, encode } from '../src/codec';
import { defaults } from '../src/model';
test('share links decode complete settings and reject conflicting code metadata', () => {
  const settings = { ...defaults, cl_crosshair_length: 17, cl_crosshair_friendly_warning: 1 };
  const url = new URL('https://delli.cc/');
  url.searchParams.set('code', encode(settings));
  url.searchParams.set('settings', JSON.stringify(settings));
  assert.deepEqual(decode(url.toString()).settings, settings);
  url.searchParams.set('settings', JSON.stringify({ ...settings, cl_crosshair_length: 18 }));
  assert.throws(() => decode(url.toString()), /conflicting/);
  url.searchParams.delete('settings');
  assert.equal(decode(url.toString()).settings.cl_crosshair_length, 17);
  assert.throws(() => decode('https://delli.cc/'), /does not contain/);
});

test('share links reject nested URLs instead of recursively decoding them', () => {
  assert.throws(
    () => decode('https://delli.cc/?code=' + encodeURIComponent('https://delli.cc/?code=invalid')),
    /supported crosshair code/,
  );
});

test('share links with malformed JSON settings fail with a clear message', () => {
  const url = new URL('https://delli.cc/');
  url.searchParams.set('code', encode(defaults));
  url.searchParams.set('settings', '{bad json');
  assert.throws(() => decode(url.toString()), /not valid JSON/);
});
test('share links accept float noise that encodes to the same code', () => {
  const settings = { ...defaults, cl_ironsight_dot_scale: 0.3 };
  const url = new URL('https://delli.cc/');
  url.searchParams.set('code', encode(settings));
  url.searchParams.set('settings', JSON.stringify({ ...settings, cl_ironsight_dot_scale: 0.1 + 0.2 }));
  assert.equal(decode(url.toString()).settings.cl_ironsight_dot_scale, 0.1 + 0.2);
});

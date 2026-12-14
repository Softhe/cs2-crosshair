import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, encode } from '../src/codec';
import {
  filterPros,
  proSettings,
  roleList,
  type ProCrosshair,
  type ProCrosshairData,
} from '../src/pro-crosshairs';
import data from '../src/pro-crosshairs.json';
import sources from '../scripts/pro-crosshair-sources.json';

const { players } = data as ProCrosshairData;

test('every pro entry carries a CS2 share code that round-trips', () => {
  assert.ok(players.length > 100);
  for (const pro of players) {
    assert.match(pro.code, /^CS[A-Za-z0-9]{44}$/, pro.player);
    const decoded = decode(pro.code);
    assert.equal(decoded.legacy, false, pro.player);
    assert.equal(encode(decoded.settings), pro.code, pro.player);
  }
});

test('stored CS2 codes match a fresh conversion of the source code', () => {
  const codes: Record<string, string> = sources.codes;
  assert.equal(Object.keys(codes).length, players.length);
  for (const pro of players) assert.equal(encode(decode(codes[pro.slug]!).settings), pro.code, pro.player);
});

test('pro slugs are unique and every entry has a name', () => {
  assert.equal(new Set(players.map((p) => p.slug)).size, players.length);
  assert.ok(players.every((p) => p.player.trim()));
});

const sample: ProCrosshair[] = [
  { player: 'Gnøffe', slug: 'gnoffe', team: 'Team A', role: 'Rifler', code: '' },
  { player: 'zywoo', slug: 'zywoo', team: 'Team Vitality', role: 'AWPer', code: '' },
  { player: 'coachy', slug: 'coachy', team: 'Vitality Academy', role: 'Coach', code: '' },
  { player: 'odd', slug: 'odd', team: 'Team B', role: 'Support', code: '' },
];

test('pro search matches nickname or team, ignoring case and accents, within a role', () => {
  assert.deepEqual(
    filterPros(sample, 'GNOFFE', null).map((p) => p.slug),
    ['gnoffe'],
  );
  assert.deepEqual(
    filterPros(sample, ' vitality ', null).map((p) => p.slug),
    ['zywoo', 'coachy'],
  );
  assert.deepEqual(
    filterPros(sample, 'vitality', 'Coach').map((p) => p.slug),
    ['coachy'],
  );
  assert.equal(filterPros(sample, '', null).length, sample.length);
});

test('roles list known roles first and unknown ones after', () => {
  assert.deepEqual(roleList(sample), ['Rifler', 'AWPer', 'Coach', 'Support']);
});

test('a code that cannot be decoded is reported, not thrown', () => {
  const result = proSettings({ ...sample[0]!, code: 'CS-not-a-code' });
  assert.ok('error' in result);
});

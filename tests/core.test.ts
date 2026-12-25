import type { Settings } from '../src/model';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, importConfig, describeAdjustments } from '../src/codec';
import { downloadConfig } from '../src/config-export';
import { defaults, styles, styleFields, validateSettings, commands, safeAlias, autoexec } from '../src/model';
import { validateLibrary } from '../src/storage';
import { simulatedSpread } from '../src/preview-motion';

const importCommands = (text: string) => importConfig(text).settings;
const cfg = (settings: Settings) => downloadConfig(settings, '');
test('synthetic dynamic spread respects the configured range above 25 pixels', () => {
  for (const style of [0, 1, 7]) {
    assert.equal(simulatedSpread(style, 255, 1), 255);
    assert.equal(simulatedSpread(style, 64, 1), 64);
    assert.equal(simulatedSpread(style, 0, 1), 0);
    assert.equal(simulatedSpread(style, 128, 0.5), 64);
  }
  assert.equal(simulatedSpread(4, 255, 1), 0);
});

const original = 'CSxkMfFVRUG6fRehdb2CvLNuajHopsuAQ5O38aVLPTTPHj';
const probe = 'CSxMSnbcU6TWxCqXiHQJnOiZUdmH7fYtzVys2xfV3kqTBa';
test('matches the exact code exported by installed CS2 1.41.8.8', () => {
  const { settings: s } = decode(original);
  assert.equal(s.cl_crosshairstyle, 4);
  assert.equal(s.cl_crosshaircolor_g, 200);
  assert.equal(s.cl_crosshairoutline_a, 180);
  assert.equal(s.cl_crosshair_dynamic_splitdist, 8);
  assert.equal(s.cl_crosshair_dynamic_splitalpha_innermod, 1);
  assert.equal(s.cl_crosshair_dynamic_splitalpha_outermod, 0.5);
  assert.equal(s.cl_crosshair_dynamic_maxdist_splitratio, 0.3);
  assert.equal(s.cl_ironsight_usecrosshaircolor, 1);
  assert.equal(s.cl_ironsight_dot_scale, 1);
  assert.equal(encode(s), original);
});
test('matches the independently exported scope probe', () => {
  const s = decode(probe).settings;
  assert.equal(s.cl_crosshairstyle, 2);
  assert.equal(s.cl_ironsight_dot_scale, 0.45);
  assert.equal(encode(s), probe);
});
test('matches a website-generated code accepted and re-exported unchanged by CS2', () => {
  const code = 'CSsNwa7oeYoRNiRWDNFuWkKojpTuqO7f4KyCsaUxonMtqD';
  const s = decode(code).settings;
  assert.equal(s.cl_crosshairstyle, 9);
  assert.equal(s.cl_crosshair_dynamic_splitalpha_innermod, 0.67);
  assert.equal(s.cl_crosshair_dynamic_splitalpha_outermod, 0.43);
  assert.equal(s.cl_crosshair_dynamic_maxdist_splitratio, 0.58);
  assert.equal(s.cl_ironsight_dot_scale, 1.37);
  assert.equal(s.cl_ironsight_usecrosshaircolor, 0);
  assert.equal(s.cl_crosshairoutline_r, 130);
  assert.equal(s.cl_crosshairoutline_g, 27);
  assert.equal(encode(s), code);
});
test('round trips all ten styles, colors, outline modes, boundaries and packed fields', () => {
  for (const [style] of styles)
    for (const outline of [0, 1, 2]) {
      const s = {
        ...defaults,
        cl_crosshairstyle: style,
        cl_crosshair_drawoutline: outline,
        cl_crosshair_thickness: 32,
        cl_crosshair_gap: style === 2 ? -10 : 128,
        cl_crosshair_length: 255,
        cl_crosshaircolor_a: 17,
        cl_crosshairoutline_r: 73,
        cl_crosshairoutline_g: 234,
        cl_crosshairoutline_b: 9,
        cl_crosshairoutline_a: 112,
        cl_crosshair_dynamic_splitdist: 127,
        cl_crosshair_dynamic_splitalpha_innermod: 0.67,
        cl_crosshair_dynamic_splitalpha_outermod: 0.43,
        cl_crosshair_dynamic_maxdist_splitratio: 0.58,
        cl_ironsight_dot_scale: 1.37,
        cl_ironsight_usecrosshaircolor: 1,
        cl_crosshairdot: 1,
        cl_crosshair_t: 1,
      };
      assert.deepEqual(decode(encode(s)).settings, s);
    }
});
test('rejects corruption, wrong alphabets, match codes, oversized values and future layouts', () => {
  assert.throws(() => decode(original.slice(0, -1) + 'A'));
  assert.throws(() => decode(original.replace('x', '0')));
  assert.throws(() => decode('CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK'));
  assert.throws(() => validateSettings({ ...defaults, cl_crosshair_thickness: Infinity }));
  assert.throws(() => validateSettings({ ...defaults, cl_crosshair_drawoutline: 3 }));
  assert.throws(() => validateSettings({ quit: 1 }));
});
test('config importer round trips all settings and ignores unrelated commands', () => {
  const s = {
    ...defaults,
    cl_crosshair_gap: -4,
    cl_crosshairstyle: 2,
    cl_ironsight_dot_scale: 0.51,
    cl_grenadecrosshairdelay_smoke: 0.35,
    cl_grenadecrosshair_smoke: 0,
  };
  assert.deepEqual(importCommands(cfg(s) + '\nquit; bind x quit; fps_max 0'), s);
  assert.equal(importCommands('cl_crosshair_recoil "false"').cl_crosshair_recoil, 0);
  assert.equal(importCommands('cl_crosshair_recoil "TRUE"').cl_crosshair_recoil, 1);
  assert.equal(importCommands('cl_crosshair_recoil "False"').cl_crosshair_recoil, 0);
  assert.throws(() => importCommands('alias stolen "quit"; quit'));
  assert.equal(importCommands('cl_crosshair_length "999"').cl_crosshair_length, 255);
  assert.ok(!commands(defaults).includes('cl_crosshairsize'));
});
test('config import fits values the game accepts but a share code cannot carry, and reports them', () => {
  const { settings, adjusted } = importConfig(
    'cl_crosshair_gap "-15"; cl_crosshair_thickness "1.5"; cl_crosshairstyle "11"; cl_ironsight_dot_scale ".333"; cl_crosshair_length "3"',
    { ...defaults, cl_crosshairstyle: 4 },
  );
  assert.equal(settings.cl_crosshair_gap, -10);
  assert.equal(settings.cl_crosshair_thickness, 2);
  assert.equal(settings.cl_crosshairstyle, 4, 'an unsupported style keeps the current one');
  assert.equal(settings.cl_ironsight_dot_scale, 0.33);
  assert.equal(settings.cl_crosshair_length, 3);
  assert.deepEqual(
    adjusted.map((a) => [a.key, a.from, a.to, a.kept]),
    [
      ['cl_crosshair_gap', -15, -10, false],
      ['cl_crosshair_thickness', 1.5, 2, false],
      ['cl_crosshairstyle', 11, 4, true],
      ['cl_ironsight_dot_scale', 0.333, 0.33, false],
    ],
  );
  assert.match(
    describeAdjustments(adjusted),
    /^Config imported. Adjusted to supported values: cl_crosshair_gap -15 → -10; .*cl_crosshairstyle 11 is not supported, kept 4, and 1 more\./,
  );
  assert.deepEqual(importConfig(cfg(defaults)).adjusted, []);
  assert.deepEqual(
    importConfig('cl_crosshair_gap "-15"; cl_crosshair_gap "2"').adjusted,
    [],
    'a later valid value clears the report',
  );
});
test('alias and file names cannot inject commands or traverse directories', () => {
  for (const name of ['../bad', 'bad;quit', 'bad"quit', 'quit', 'exec', 'cl_test', 'bad space', '1bad'])
    assert.throws(() => safeAlias(name));
  assert.equal(autoexec(defaults, 'team_green'), 'alias team_green "exec crosshair_team_green.cfg"');
  assert.equal(safeAlias(''), '');
});
test('alias blocklist only rejects exact command words, not names that start with them', () => {
  for (const name of [
    'exit_strategy',
    'crosshair_fan',
    'quit_claim',
    'bind_menu',
    'echo_location',
    'clear_sight',
  ])
    assert.equal(safeAlias(name), name);
  for (const name of [
    'quit',
    'exit',
    'exec',
    'alias',
    'bind',
    'unbind',
    'clear',
    'echo',
    'crosshair',
    'QUIT',
    'cl_test',
    'sv_cheats',
    'host_map',
  ])
    assert.throws(() => safeAlias(name));
});
test('range errors name the setting, the value, and the supported range', () => {
  assert.throws(
    () => validateSettings({ ...defaults, cl_crosshair_gap: -11 }),
    /cl_crosshair_gap.*-11.*-10\.\.128.*-3840\.\.3840/,
  );
  assert.throws(
    () => validateSettings({ ...defaults, cl_crosshair_gap: 129 }),
    /cl_crosshair_gap.*129.*-10\.\.128/,
  );
  assert.throws(
    () => validateSettings({ ...defaults, cl_crosshair_screen_height: 20000 }),
    /cl_crosshair_screen_height.*20000.*240\.\.16384/,
  );
  assert.throws(() => validateSettings({ ...defaults, cl_crosshair_screen_height: 239 }), /240\.\.16384/);
});
test('menu visibility follows the game style contract', () => {
  const keys = (style: number) => styleFields({ ...defaults, cl_crosshairstyle: style }).map((f) => f.key);
  assert.ok(!keys(6).includes('cl_crosshairdot'));
  assert.ok(!keys(3).includes('cl_crosshair_length'));
  assert.ok(keys(2).includes('cl_crosshair_dynamic_splitalpha_innermod'));
  assert.ok(!keys(4).includes('cl_crosshair_dynamic_spread_limit'));
  assert.ok(keys(9).includes('cl_crosshair_dynamic_maxdist_splitratio'));
});
test('library validates hostile and malformed backups without executing content', () => {
  assert.throws(() => validateLibrary({ entries: [] }));
  assert.throws(() => validateLibrary([{ name: 'Bad', favorite: true, settings: { quit: 1 } }]));
  const safe = validateLibrary([
    { name: '<script>quit</script>', favorite: true, alias: 'team_green', settings: defaults },
  ]);
  assert.equal(safe[0]!.name, '<script>quit</script>');
  assert.deepEqual(safe[0]!.settings, defaults);
});

test('classic dynamic negative gaps preserve the game-accepted fixture and UI bounds', () => {
  const fixture = 'CStze9KaaSzUFEQnoTiEBNk57fajhPpmz3oPNOEMPVMCAA';
  const settings = decode(fixture).settings;
  assert.equal(settings.cl_crosshairstyle, 2);
  assert.equal(settings.cl_crosshair_gap, -4);
  assert.equal(encode(settings), fixture);
  for (const [style] of styles) {
    const gap = styleFields({ ...defaults, cl_crosshairstyle: style }).find(
      (field) => field.key === 'cl_crosshair_gap',
    );
    if (gap) assert.equal(gap.min, -10);
  }
  assert.throws(() => validateSettings({ ...settings, cl_crosshair_gap: -11 }));
});
test('September CSGO codes accept the version-3+ partial checksum and keep the gap byte unsigned', () => {
  const b = new Uint8Array(18),
    view = new DataView(b.buffer);
  b[1] = 4;
  b[2] = 4;
  b.set([0, 255, 0, 255], 3);
  b[7] = 4;
  b[8] = 5;
  b[9] = 0;
  view.setUint32(10, 3 | (2 << 23) | (1 << 28), true);
  view.setUint16(14, 1080, true);
  b[16] = 7;
  b[17] = 9;
  const toCode = (bytes: Uint8Array) => {
    const alphabet = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
    let n = bytes.reduce((v, x) => (v << 8n) | BigInt(x), 0n),
      out = '';
    for (let i = 0; i < 25; i++) {
      out += alphabet[Number(n % 57n)];
      n /= 57n;
    }
    return 'CSGO-' + out.match(/.{5}/g)!.join('-');
  };
  b[0] = b.slice(1, 16).reduce((s, x) => s + x, 0) & 255; // bytes 16-17 are excluded, so the full-sum checksum differs
  const { settings, legacy } = decode(toCode(b));
  assert.equal(legacy, true);
  assert.equal(settings.cl_crosshair_gap, 4);
  assert.equal(settings.cl_crosshair_thickness, 2);
  assert.equal(settings.cl_crosshair_drawoutline, 1);
  // The format stores gap unsigned (0-255): 254 is above the editor's range, not -2, and is fitted to its top.
  b[7] = 254;
  b[0] = b.slice(1, 16).reduce((s, x) => s + x, 0) & 255;
  const fitted = decode(toCode(b));
  assert.equal(fitted.settings.cl_crosshair_gap, 128);
  assert.match(fitted.note!, /September CSGO code.*cl_crosshair_gap 254 → 128/);
  b[0]++;
  assert.throws(() => decode(toCode(b)), /checksum/);
});
test('config import treats cvar names case-insensitively like the game console', () => {
  assert.equal(importCommands('CL_CROSSHAIRSTYLE 4; Cl_Crosshair_Gap -2').cl_crosshair_gap, -2);
});

/** Re-encode a code after changing its raw bytes, as the game does for values set in the console. */
function patched(change: (view: DataView) => void): string {
  const alphabet = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
  let number = 0n;
  for (const c of [...encode(defaults).slice(2)].reverse())
    number = number * 57n + BigInt(alphabet.indexOf(c));
  const bytes = new Uint8Array(32);
  for (let i = 31; i >= 0; i--, number >>= 8n) bytes[i] = Number(number & 255n);
  change(new DataView(bytes.buffer));
  bytes[0] = bytes.slice(1).reduce((sum, b) => sum + b, 0) & 255;
  for (const b of bytes) number = (number << 8n) | BigInt(b);
  let code = 'CS';
  for (let i = 0; i < 44; i++, number /= 57n) code += alphabet[Number(number % 57n)];
  return code;
}
test('a game code outside the studio range is fitted and reported', () => {
  const code = patched((view) => {
    view.setInt16(14, -12, true);
    view.setUint8(13, (view.getUint8(13) & 192) | 40);
  });
  const result = decode(code);
  assert.deepEqual(
    { ...result.settings },
    { ...defaults, cl_crosshair_gap: -10, cl_crosshair_thickness: 32 },
  );
  assert.equal(
    result.note,
    'Crosshair imported. Adjusted to supported values: cl_crosshair_thickness 40 → 32; cl_crosshair_gap -12 → -10.',
  );
  assert.equal(decode('https://delli.cc/?code=' + code).note, result.note);
  assert.equal(decode(encode(defaults)).note, undefined);
  // No nearest value exists for a style the studio does not know.
  assert.throws(() => decode(patched((view) => view.setUint8(4, 11))), /cl_crosshairstyle/);
});

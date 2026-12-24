import { convertLegacy, COMMUNITY_MODEL_VERSION } from './converter';
import { defaults, fitSetting, validateSettings, type Settings } from './model';
import { assignedName, LEGACY_ONLY_CVARS, normalizeCode, statements } from './import-detect';

// CS2 1.41.8.8. Byte layout verified against codes exported by the game.
const alphabet = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
/** Ordinal of each alphabet character for O(1) lookups while decoding. */
const alphabetIndex: Uint8Array = (() => {
  const table = new Uint8Array(128).fill(255);
  for (let i = 0; i < alphabet.length; i++) table[alphabet.charCodeAt(i)] = i;
  return table;
})();
function checksum(bytes: Uint8Array, end = bytes.length): number {
  return bytes.slice(1, end).reduce((sum, b) => sum + b, 0) & 255;
}
function pack(bytes: Uint8Array, count: number): string {
  let number = 0n;
  for (const byte of bytes) number = (number << 8n) | BigInt(byte);
  let text = '';
  for (let i = 0; i < count; i++) {
    text += alphabet[Number(number % 57n)];
    number /= 57n;
  }
  if (number) throw Error('Share code exceeds supported size.');
  return text;
}
/** `partialChecksum`: CSGO version-3+ codes are reported to checksum only bytes 1..15 (matches the vendored decoder). */
function unpack(text: string, length: number, partialChecksum = false): Uint8Array {
  let number = 0n;
  for (let i = text.length - 1; i >= 0; i--) {
    const unit = text.charCodeAt(i);
    const digit = unit < 128 ? alphabetIndex[unit] : undefined;
    if (digit === undefined || digit === 255) throw Error('Invalid share-code character.');
    number = number * 57n + BigInt(digit);
  }
  if (number >> (BigInt(length) * 8n)) throw Error('Share code exceeds supported size.');
  const bytes = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    bytes[i] = Number(number & 255n);
    number >>= 8n;
  }
  if (
    checksum(bytes) !== bytes[0] &&
    !(partialChecksum && bytes[1]! >= 3 && checksum(bytes, 16) === bytes[0])
  )
    throw Error('Invalid crosshair checksum. Check the entire code.');
  return bytes;
}
export function encode(s: Settings): string {
  s = validateSettings(s);
  const b = new Uint8Array(32);
  const view = new DataView(b.buffer);
  b[1] = 1;
  view.setUint16(2, s.cl_crosshair_screen_height, true);
  b[4] =
    s.cl_crosshairstyle | (s.cl_crosshair_recoil << 5) | (s.cl_crosshairdot << 6) | (s.cl_crosshair_t << 7);
  (['r', 'g', 'b', 'a'] as const).forEach((c, i) => {
    b[5 + i] = s[`cl_crosshaircolor_${c}`];
    b[9 + i] = s[`cl_crosshairoutline_${c}`];
  });
  b[13] = s.cl_crosshair_thickness | (s.cl_crosshair_drawoutline << 6);
  view.setInt16(14, s.cl_crosshair_gap, true);
  b[16] = s.cl_crosshair_length;
  b[17] = s.cl_crosshair_dynamic_spread_limit;
  const packed =
    BigInt(s.cl_crosshair_dynamic_splitdist) |
    (BigInt(Math.round(s.cl_crosshair_dynamic_splitalpha_innermod * 100)) << 7n) |
    (BigInt(Math.round(s.cl_crosshair_dynamic_splitalpha_outermod * 100) - 30) << 14n) |
    (BigInt(Math.round(s.cl_crosshair_dynamic_maxdist_splitratio * 100)) << 21n) |
    (BigInt(s.cl_ironsight_usecrosshaircolor) << 28n);
  for (let i = 0; i < 4; i++) b[18 + i] = Number((packed >> BigInt(i * 8)) & 255n);
  b[22] = Math.round(s.cl_ironsight_dot_scale * 100) - 10;
  b[0] = checksum(b);
  return 'CS' + pack(b, 44);
}
export type Decoded = {
  settings: Settings;
  legacy: boolean;
  note?: string;
  /** Converter notes for an old version-1 code. */ warnings?: string[];
  /** Values the game allows but the studio does not, fitted into range. */
  adjusted?: ConfigAdjustment[];
};
/**
 * Fit what a code carries into the studio's ranges. The console accepts more than the menu (gap -12), so the game
 * can export such codes. A style or outline mode the studio does not know has no nearest value and still fails.
 */
function fitCode(s: Settings): { settings: Settings; adjusted?: ConfigAdjustment[]; note?: string } {
  const adjusted: ConfigAdjustment[] = [];
  const fitted = { ...s };
  for (const [key, from] of Object.entries(s)) {
    const to = fitSetting(key, from);
    // Tolerance: values read back from hundredths carry float noise, which is not an adjustment.
    if (to === undefined || Math.abs(to - from) < 1e-9) continue;
    fitted[key] = to;
    adjusted.push({ key, from, to, kept: false });
  }
  const settings = validateSettings(fitted);
  return adjusted.length
    ? { settings, adjusted, note: `Crosshair imported. ${adjustmentList(adjusted)}` }
    : { settings };
}
export function decode(input: string, legacyHeight = 1080, base: Settings = defaults): Decoded {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text);
    // Chat and phones lower-case the prefix; the code body stays case-sensitive.
    const raw =
      url.searchParams.get('code') ??
      url.searchParams.get('crosshair') ??
      (/^\/cs/i.test(url.pathname) ? url.pathname.slice(1) : null);
    const shared = raw === null ? null : normalizeCode(raw.trim());
    const complete = url.searchParams.get('settings');
    if (!shared && !complete) throw Error('This link does not contain crosshair settings.');
    if (shared && !shared.startsWith('CS'))
      throw Error('This link does not contain a supported crosshair code.');
    const parsed = shared ? decode(shared, legacyHeight, base) : null;
    if (complete) {
      let raw: unknown;
      try {
        raw = JSON.parse(complete);
      } catch {
        throw Error("The link's settings are not valid JSON.");
      }
      const settings = validateSettings(raw);
      // Compare what the code stores, so float noise (0.30000000000000004) that encodes identically is not a conflict.
      if (parsed && encode(settings) !== encode(parsed.settings))
        throw Error('The link contains conflicting crosshair settings.');
      return { ...parsed, settings, legacy: parsed?.legacy ?? false };
    }
    return parsed!;
  }
  const code = text;
  if (/^CS[A-Za-z0-9]{44}$/.test(code)) {
    const b = unpack(code.slice(2), 32);
    const view = new DataView(b.buffer);
    if (b[1] !== 1)
      throw Error(`This CS code uses an unsupported format version (${b[1]} in byte 1; expected 1).`);
    const reservedByte = b.findIndex((x, i) => i >= 23 && x !== 0);
    if (b[21]! & 224 || reservedByte >= 0)
      throw Error(
        `This code contains unknown settings${reservedByte >= 0 ? ` (reserved byte ${reservedByte} is ${b[reservedByte]!})` : ' (reserved bits set in byte 21)'}. It cannot be safely edited yet.`,
      );
    const s = { ...defaults };
    s.cl_crosshair_screen_height = view.getUint16(2, true);
    s.cl_crosshairstyle = b[4]! & 31;
    s.cl_crosshair_recoil = (b[4]! >> 5) & 1;
    s.cl_crosshairdot = (b[4]! >> 6) & 1;
    s.cl_crosshair_t = b[4]! >> 7;
    ['r', 'g', 'b', 'a'].forEach((c, i) => {
      s[`cl_crosshaircolor_${c}`] = b[5 + i]!;
      s[`cl_crosshairoutline_${c}`] = b[9 + i]!;
    });
    s.cl_crosshair_thickness = b[13]! & 63;
    s.cl_crosshair_drawoutline = b[13]! >> 6;
    s.cl_crosshair_gap = view.getInt16(14, true);
    s.cl_crosshair_length = b[16]!;
    s.cl_crosshair_dynamic_spread_limit = b[17]!;
    const bits = BigInt(view.getUint32(18, true));
    s.cl_crosshair_dynamic_splitdist = Number(bits & 127n);
    s.cl_crosshair_dynamic_splitalpha_innermod = Number((bits >> 7n) & 127n) / 100;
    s.cl_crosshair_dynamic_splitalpha_outermod = (Number((bits >> 14n) & 127n) + 30) / 100;
    s.cl_crosshair_dynamic_maxdist_splitratio = Number((bits >> 21n) & 127n) / 100;
    s.cl_ironsight_usecrosshaircolor = Number((bits >> 28n) & 1n);
    s.cl_ironsight_dot_scale = (b[22]! + 10) / 100;
    return { ...fitCode(s), legacy: false };
  }
  if (/^CSGO(-[A-Za-z0-9]{5}){5}$/.test(code)) {
    const b = unpack(code.slice(5).replaceAll('-', ''), 18, true);
    const view = new DataView(b.buffer);
    const s = { ...defaults };
    if (![1, 3, 4].includes(b[1]!))
      throw Error('This is not a supported crosshair code. Match codes cannot be imported.');
    if (b[1] === 1) {
      const converted = convertLegacy(code, legacyHeight, legacyHeight, base);
      return {
        settings: converted.settings,
        legacy: true,
        warnings: converted.warnings,
        note: `Converted an old CSGO code, assuming it was made for ${legacyHeight}p, with the ${COMMUNITY_MODEL_VERSION} reconstruction. Pixel matching is approximate; check it in CS2. To change the assumed height, open Import options → Convert old settings.`,
      };
    }
    const bits = view.getUint32(10, true);
    s.cl_crosshairstyle = b[2]! & 15;
    s.cl_crosshair_recoil = (b[2]! >> 4) & 1;
    s.cl_crosshairdot = (b[2]! >> 6) & 1;
    s.cl_crosshair_t = b[2]! >> 7;
    ['r', 'g', 'b', 'a'].forEach((c, i) => (s[`cl_crosshaircolor_${c}`] = b[3 + i]!));
    s.cl_crosshair_gap = b[7]!;
    s.cl_crosshair_length = b[8]!;
    s.cl_crosshair_dynamic_spread_limit = b[9]!;
    s.cl_crosshair_dynamic_splitdist = bits & 127;
    s.cl_crosshair_dynamic_splitalpha_innermod = ((bits >>> 7) & 31) / 20;
    s.cl_crosshair_dynamic_splitalpha_outermod = (((bits >>> 12) & 15) + 6) / 20;
    s.cl_crosshair_dynamic_maxdist_splitratio = ((bits >>> 16) & 127) / 100;
    s.cl_crosshair_thickness = (bits >>> 23) & 31;
    s.cl_crosshair_drawoutline = b[1] === 4 ? (b[13]! >> 4) & 3 : (b[2]! >> 5) & 1;
    s.cl_crosshair_screen_height = view.getUint16(14, true);
    const fitted = fitCode(s);
    return {
      ...fitted,
      legacy: true,
      note:
        'Imported a September CSGO code. Outline color and scope dot settings were absent and use defaults.' +
        (fitted.adjusted ? ' ' + adjustmentList(fitted.adjusted) : ''),
    };
  }
  if (/^CS[A-Za-z0-9]+$/.test(code) && !code.startsWith('CSGO'))
    throw Error(
      `This looks like a CS2 share code, but it has ${code.length} characters instead of 46. Check that the whole code was copied.`,
    );
  throw Error('Paste a complete CS crosshair code or a supported CSGO crosshair code.');
}
/** A config value the importer changed: fitted into range, or not supported and left as it was. */
export type ConfigAdjustment = { key: string; from: number; to: number; kept: boolean };
export type ConfigImport = {
  settings: Settings;
  adjusted: ConfigAdjustment[];
  /** Distinct studio settings the text assigned. */
  applied: number;
  /** Statements that are not studio settings (binds, aliases, other cvars) and were skipped, never run. */
  skipped: number;
  /** Old cvars the current game still saves hidden (cl_crosshairsize …); they do not describe this crosshair. */
  leftovers: string[];
};
const VALUE = /^"?(cl_[a-z0-9_]+)"?(?:\s*=\s*|\s+)"?(-?\d+(?:\.\d+)?|-?\.\d+|true|false)"?(?:\s+.*)?$/i;
/**
 * Read cl_ settings from a .cfg, .vcfg, console line or `find crosshair` output. Statements are split as the
 * console does (quotes protect `;`), so bind and alias bodies are skipped, never applied. Values the game accepts
 * but the studio cannot carry (gap -15, thickness 1.5, style 11) are fitted or kept at their current value and
 * reported, rather than failing the whole import.
 */
export function importConfig(text: string, base = defaults): ConfigImport {
  if (text.length > 200000) throw Error('Config is too large.');
  const s = { ...base };
  const seen = new Set<string>();
  const adjusted = new Map<string, ConfigAdjustment>();
  const leftovers = new Set<string>();
  let skipped = 0;
  for (const statement of statements(text)) {
    // Empty text and the braces and section titles of a .vcfg carry no setting.
    if (!statement || /^[{}]$|^"[^"]*"$/.test(statement)) continue;
    const match = VALUE.exec(statement);
    const key = match?.[1]?.toLowerCase();
    const raw = match?.[2]?.toLowerCase();
    if (key === undefined || raw === undefined || !Object.hasOwn(defaults, key)) {
      const name = assignedName(statement);
      if (name && LEGACY_ONLY_CVARS.has(name)) leftovers.add(name);
      else skipped++;
      continue;
    }
    const val = raw === 'true' ? 1 : raw === 'false' ? 0 : Number(raw);
    const fitted = fitSetting(key, val);
    seen.add(key);
    if (fitted === val) {
      s[key] = val;
      adjusted.delete(key);
      continue;
    }
    if (fitted !== undefined) s[key] = fitted;
    adjusted.set(key, { key, from: val, to: s[key]!, kept: fitted === undefined });
  }
  if (!seen.size) throw Error('No current CS2 crosshair settings found. Unrelated commands are ignored.');
  return {
    settings: validateSettings(s),
    adjusted: [...adjusted.values()],
    applied: seen.size,
    skipped,
    leftovers: [...leftovers],
  };
}
function adjustmentList(adjusted: ConfigAdjustment[]): string {
  const shown = adjusted
    .slice(0, 3)
    .map((a) =>
      a.kept ? `${a.key} ${a.from} is not supported, kept ${a.to}` : `${a.key} ${a.from} → ${a.to}`,
    );
  const more = adjusted.length > 3 ? `, and ${adjusted.length - 3} more` : '';
  return `Adjusted to supported values: ${shown.join('; ')}${more}.`;
}
/** One-line summary of config adjustments for a notice. */
export function describeAdjustments(adjusted: ConfigAdjustment[]): string {
  return `Config imported. ${adjustmentList(adjusted)}`;
}
/** The notice for a finished config import: what was applied, adjusted and skipped. */
export function describeConfigImport(result: ConfigImport): { text: string; tone: 'success' | 'warning' } {
  const parts = [
    result.adjusted.length
      ? describeAdjustments(result.adjusted)
      : `Imported ${result.applied} crosshair setting${result.applied === 1 ? '' : 's'} from the config.`,
  ];
  if (result.skipped)
    parts.push(
      `Skipped ${result.skipped} other line${result.skipped === 1 ? '' : 's'} (binds, aliases and unrelated settings); nothing was run.`,
    );
  if (result.leftovers.length)
    parts.push(`Ignored hidden old values the current game no longer uses: ${result.leftovers.join(', ')}.`);
  return { text: parts.join(' '), tone: result.adjusted.length ? 'warning' : 'success' };
}

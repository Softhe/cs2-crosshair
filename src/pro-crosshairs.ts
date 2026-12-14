import { decode } from './codec';
import type { Settings } from './model';

export type ProCrosshair = {
  player: string;
  /** Unique per player; two pros can share a nickname. */
  slug: string;
  team: string;
  role: string;
  /** CS2 share code. The source's original (old CSGO) code is in scripts/pro-crosshair-sources.json, outside the app bundle. */
  code: string;
};
export type ProCrosshairData = { source: string; updated: string; players: ProCrosshair[] };

export const ALL_ROLES = 0;

/** Roles in the order the filter lists them, after "All roles". */
export function roleList(players: readonly ProCrosshair[]): string[] {
  const order = ['Rifler', 'AWPer', 'Entry', 'IGL', 'Coach'];
  const roles = [...new Set(players.map((p) => p.role).filter(Boolean))];
  return roles.sort(
    (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b),
  );
}

// Letters that NFKD leaves whole, so "gnoffe" still finds Gnøffe.
const SPELLED: Record<string, string> = {
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ı: 'i',
};
const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[øæœßłđðþı]/g, (c) => SPELLED[c]!);

/** Players whose nickname or team contains the search, in the source's order. */
export function filterPros(
  players: readonly ProCrosshair[],
  search: string,
  role: string | null,
): ProCrosshair[] {
  const query = fold(search.trim());
  return players.filter(
    (p) =>
      (!role || p.role === role) &&
      (!query || fold(p.player).includes(query) || fold(p.team).includes(query)),
  );
}

export type ProSettings = { settings: Settings } | { error: string };

const cache = new Map<string, ProSettings>();
/** Decode a pro's code once; the list re-renders often while searching. */
export function proSettings(pro: ProCrosshair): ProSettings {
  let result = cache.get(pro.code);
  if (!result) {
    try {
      result = { settings: decode(pro.code).settings };
    } catch (error) {
      result = { error: error instanceof Error ? error.message : String(error) };
    }
    cache.set(pro.code, result);
  }
  return result;
}

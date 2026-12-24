import { cleanName, migrateSettings, safeAlias, type Settings } from './model';
import { newId } from './ids';
export type Saved = {
  id: string;
  name: string;
  alias: string;
  settings: Settings;
  favorite: boolean;
  date: string;
};

const memory = new Map<string, string>();

function local(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

function remember(key: string, serialized: string): void {
  try {
    memory.set(key, serialized);
  } catch {
    /* Memory fallback is best-effort. */
  }
}

/** The stored text itself, so data that no longer parses can still be kept. Null when nothing is stored. */
export function readRaw(key: string): string | null {
  const full = 'delli.v3.' + key;
  const pending = memory.get(full);
  if (pending !== undefined) return pending;
  try {
    return local()?.getItem(full) ?? null;
  } catch {
    return null;
  }
}
/** Store text as it is. True only when it reads back unchanged. */
export function writeRaw(key: string, raw: string): boolean {
  const full = 'delli.v3.' + key;
  try {
    const store = local();
    store?.setItem(full, raw);
    return store?.getItem(full) === raw;
  } catch {
    return false;
  }
}
export function removeRaw(key: string): void {
  try {
    local()?.removeItem('delli.v3.' + key);
  } catch {
    /* Blocked storage holds nothing to remove. */
  }
}

export function read<T>(key: string, fallback: T): T {
  const full = 'delli.v3.' + key;
  const pending = memory.get(full);
  if (pending !== undefined) return JSON.parse(pending) as T;
  const store = local();
  if (store) {
    try {
      const raw = store.getItem(full);
      if (raw !== null && raw !== undefined) return (JSON.parse(raw) as T) ?? fallback;
      return fallback;
    } catch {
      /* No pending write is available. Use the caller's default. */
    }
  }
  return fallback;
}

export function write(key: string, value: unknown, fallback = true): boolean {
  const full = 'delli.v3.' + key;
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return false;
  }
  const store = local();
  if (!store) {
    if (fallback) remember(full, serialized);
    return false;
  }
  try {
    store.setItem(full, serialized);
    try {
      memory.delete(full);
    } catch {
      /* Memory bookkeeping is best-effort. */
    }
    return true;
  } catch {
    if (fallback) remember(full, serialized);
    return false;
  }
}
export function limitLibrary(entries: Saved[]): Saved[] {
  return [
    ...entries.filter((item) => item.favorite).slice(0, 50),
    ...entries.filter((item) => !item.favorite).slice(0, 20),
  ];
}
export function validateLibrary(value: unknown): Saved[] {
  if (!Array.isArray(value) || value.length > 70) throw Error('A library may contain up to 70 crosshairs.');
  const ids = new Set<string>();
  return value.map((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.name !== 'string' ||
      !cleanName(item.name).trim() ||
      item.name.length > 80 ||
      typeof item.favorite !== 'boolean'
    )
      throw Error('Invalid library entry.');
    const id =
      typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(item.id) && !ids.has(item.id)
        ? item.id
        : newId();
    ids.add(id);
    return {
      id,
      name: cleanName(item.name),
      alias: safeAlias(typeof item.alias === 'string' ? item.alias : ''),
      favorite: item.favorite,
      date: typeof item.date === 'string' ? item.date : new Date().toISOString(),
      settings: migrateSettings(item.settings),
    };
  });
}

export function settingsKey(settings: Settings): string {
  return JSON.stringify(
    Object.keys(settings)
      .sort()
      .map((key) => [key, settings[key as keyof Settings]]),
  );
}

import { useEffect, useRef, useState } from 'react';
import { gameView, validatePreferences, type GameView } from './preferences';
import { read, write } from './storage';

export type PreferenceSyncStatus =
  'storage' | 'local' | 'loading' | 'synced' | 'pending' | 'error' | 'offline' | 'limited' | 'conflict';
type Pending = { value: GameView; revision: number | null; after: number; conflict?: boolean };
type Controls = { edit: (v: GameView) => void; retry: () => void; accept: () => void };
const same = (a: GameView | null, b: GameView) => JSON.stringify(a) === JSON.stringify(b);

/** One writer per account. Edits replace the desired value, never the active request. */
export function usePreferenceSync(
  owner: string | null,
  value: GameView,
  apply: (v: GameView) => void,
  csrf: { current: string },
  checkingSession: boolean,
) {
  const [status, setStatus] = useState<PreferenceSyncStatus>('local');
  const [pendingSaved, setPendingSaved] = useState(true);
  const controls = useRef<Controls | null>(null);
  const earlyEdit = useRef<GameView | null>(null);
  useEffect(() => {
    if (!checkingSession && !owner) earlyEdit.current = null;
  }, [checkingSession, owner]);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    setPendingSaved(true);
    if (!owner) {
      setStatus('local');
      return;
    }
    const key = 'pending-view-' + owner;
    const saved = read<Pending | null>(key, null);
    let persisted = saved;
    let needsChoice = saved?.conflict === true;
    let desired: GameView | null = earlyEdit.current ?? (saved?.value ? gameView(saved.value) : null);
    earlyEdit.current = null;
    let revision: number | null = saved?.revision ?? null;
    let after = Math.min(Date.now() + 3600000, Number(saved?.after) || 0);
    let remote: GameView | null = null,
      loaded = false,
      busy = false,
      disposed = false,
      conflict = false,
      failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The request in flight. AbortSignal.any would combine its timeout and disposal, but Safari before 17.4 lacks it. */
    let request: AbortController | undefined;
    function persist() {
      // The hook already holds the in-memory edit. Only durable writes establish ownership for cleanup.
      if (!desired && (!persisted || JSON.stringify(read(key, null)) !== JSON.stringify(persisted))) {
        setPendingSaved(true);
        return;
      }
      const next = desired ? { value: desired, revision, after, conflict: needsChoice } : null;
      const ok = write(key, next, false);
      if (ok) persisted = next;
      setPendingSaved(ok);
    }
    function schedule(delay: number) {
      clearTimeout(timer);
      if (disposed || busy || conflict) return;
      const wait = after - Date.now();
      if (wait > 0) setStatus('limited');
      timer = setTimeout(() => void run(), Math.max(delay, wait));
    }
    function settle() {
      if (desired && !same(remote, desired)) {
        persist();
        setStatus('pending');
        schedule(800);
        return;
      }
      desired = null;
      persist();
      setStatus('synced');
    }
    async function run() {
      if (disposed || busy || conflict) return;
      if (after > Date.now()) {
        schedule(0);
        return;
      }
      clearTimeout(timer);
      busy = true;
      const sent = loaded ? desired : null;
      if (sent) setStatus('pending');
      else if (!loaded) setStatus('loading');
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch('/api/preferences', {
          signal: controller.signal,
          method: sent ? 'PUT' : 'GET',
          headers: { 'X-CSRF-Token': csrf.current, 'Content-Type': 'application/json' },
          body: sent ? JSON.stringify({ preferences: { gameView: sent }, revision }) : undefined,
        });
        if (disposed) return;
        if (response.status === 429) {
          const seconds = Number(response.headers.get('Retry-After'));
          after = Date.now() + 1000 * Math.min(3600, seconds > 0 ? seconds : 60);
          if (sent && desired && same(remote, desired)) {
            busy = false;
            settle();
            return;
          }
          persist();
          busy = false;
          schedule(0);
          return;
        }
        if (!response.ok && response.status !== 409 && response.status < 500) {
          busy = false;
          setStatus('error');
          return;
        }
        if (!response.ok && response.status !== 409) throw Error('Preference sync failed.');
        const data = await response.json();
        if (disposed) return;
        const snapshot = data.preferences ? validatePreferences(data.preferences).gameView : null;
        const version = data.revision ?? 0;
        if (!('preferences' in data) || !Number.isSafeInteger(version) || version < 0 || (!snapshot && sent))
          throw Error('Invalid preference snapshot.');
        const changed = revision !== null && version !== revision;
        revision = version;
        remote = snapshot;
        loaded = true;
        busy = false;
        failures = 0;
        after = 0;
        if (
          desired &&
          remote &&
          !same(remote, desired) &&
          (needsChoice || response.status === 409 || (!sent && changed))
        ) {
          conflict = true;
          needsChoice = true;
          persist();
          setStatus('conflict');
          return;
        }
        needsChoice = false;
        if (!desired) {
          if (remote) apply(remote);
          else desired = gameView(latest.current);
        }
        settle();
      } catch {
        if (disposed) return;
        busy = false;
        setStatus(navigator.onLine ? 'error' : 'offline');
        if (++failures <= 5) schedule(Math.min(30000, 1000 * 2 ** failures));
      } finally {
        clearTimeout(timeout);
      }
    }
    function retry() {
      if (busy) return;
      failures = 0;
      if (conflict) needsChoice = false;
      conflict = false;
      if (desired) persist();
      schedule(0);
    }
    function refresh() {
      if (!document.hidden && !desired && !busy && !conflict) void run();
    }
    function online() {
      if (!conflict) retry();
    }
    controls.current = {
      edit(v) {
        desired = gameView(v);
        persist();
        if (!conflict) {
          setStatus('pending');
          schedule(800);
        }
      },
      retry,
      accept() {
        if (remote) {
          apply(remote);
          desired = null;
          conflict = false;
          needsChoice = false;
          settle();
        }
      },
    };
    if (desired) {
      persist();
      apply(desired);
    }
    void run();
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      request?.abort();
      controls.current = null;
      clearTimeout(timer);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner, apply, csrf]);
  return {
    status,
    pendingSaved,
    edit(v: GameView) {
      apply(v);
      if (!owner && checkingSession) earlyEdit.current = gameView(v);
      controls.current?.edit(v);
    },
    retry: () => controls.current?.retry(),
    accept: () => controls.current?.accept(),
  };
}

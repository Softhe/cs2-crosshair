import { useCallback, useRef, useState } from 'react';
import type { Settings } from './model';

/** Changes to the same group closer together than this share one undo entry (one slider drag, one held arrow key). */
export const UNDO_GROUP_MS = 1000;
export type UndoGroup = { key: string; at: number } | null;

/** Pure push step (an `at` of Infinity keeps the group open until it is ended): a grouped change continuing the previous group keeps the existing entry. */
export function pushUndo<T>(
  items: T[],
  prev: T,
  last: UndoGroup,
  group: string | undefined,
  now: number,
): { items: T[]; last: UndoGroup } {
  const next = group ? { key: group, at: now } : null;
  if (group && last && last.key === group && now - last.at < UNDO_GROUP_MS && items.length)
    return { items, last: next };
  return { items: [...items.slice(-29), prev], last: next };
}

/**
 * One history entry. A step that loaded another crosshair also holds the library favorite being edited on the
 * side it returns to (null for none), so moving across it cannot leave the editor pointed at the wrong one.
 */
type Entry = { settings: Settings; target?: string | null };
type Apply = (settings: Settings, target?: string | null) => void;

/** Undo stack for crosshair settings. Push the current value before applying a change. */
export function useUndo(settings: Settings, target: string | null) {
  const [undo, setUndo] = useState<Entry[]>([]);
  const [future, setFuture] = useState<Entry[]>([]);
  const last = useRef<UndoGroup>(null);
  const push = useCallback(
    /**
     * `held`: the group lasts until endGroup or another change, however long the pauses.
     * `loads`: the change replaces the crosshair with another one instead of editing it.
     */
    (prev: Settings = settings, group?: string, held = false, loads = false) => {
      setFuture([]);
      const now = Date.now(),
        previous = last.current;
      last.current = group ? { key: group, at: held ? Infinity : now } : null;
      const entry: Entry = loads ? { settings: prev, target } : { settings: prev };
      setUndo((items) => pushUndo(items, entry, previous, group, now).items);
    },
    [settings, target],
  );
  const goBack = useCallback(
    (apply: Apply) => {
      const previous = undo[undo.length - 1];
      if (previous === undefined) return;
      last.current = null;
      setFuture((items) => [...items, 'target' in previous ? { settings, target } : { settings }]);
      apply(previous.settings, previous.target);
      setUndo(undo.slice(0, -1));
    },
    [undo, settings, target],
  );
  function redo(apply: Apply) {
    const next = future.at(-1);
    if (!next) return;
    last.current = null;
    setUndo((items) => [...items, 'target' in next ? { settings, target } : { settings }]);
    setFuture(future.slice(0, -1));
    apply(next.settings, next.target);
  }
  return {
    endGroup: () => {
      last.current = null;
    },
    redo,
    canRedo: future.length > 0,
    push,
    goBack,
    canUndo: undo.length > 0,
  };
}

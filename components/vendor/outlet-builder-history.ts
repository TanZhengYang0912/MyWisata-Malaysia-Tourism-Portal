export const MAX_HISTORY_STEPS = 50;
export const HISTORY_COALESCE_WINDOW_MS = 500;

export interface History<T> {
  state: T;
  canUndo: boolean;
  canRedo: boolean;
  pastCount: number;
  futureCount: number;
  commit: (next: T, coalesceKey?: string, nowMs?: number) => T;
  endCoalescedCommit: () => void;
  undo: () => T;
  redo: () => T;
  reset: (next: T) => T;
}

export function createHistory<T>(
  initial: T,
  maxSteps = MAX_HISTORY_STEPS,
  coalesceWindowMs = HISTORY_COALESCE_WINDOW_MS,
): History<T> {
  let past: T[] = [];
  let current = initial;
  let future: T[] = [];
  let activeCoalescingKey: string | null = null;
  let lastCoalescedAt = 0;

  const api: History<T> = {
    get state() {
      return current;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get pastCount() {
      return past.length;
    },
    get futureCount() {
      return future.length;
    },
    commit(next, coalesceKey, nowMs = Date.now()) {
      const withinWindow =
        Boolean(coalesceKey)
        && activeCoalescingKey === coalesceKey
        && (coalesceWindowMs <= 0 || nowMs - lastCoalescedAt <= coalesceWindowMs);

      if (withinWindow) {
        current = next;
        future = [];
        lastCoalescedAt = nowMs;
        return current;
      }

      const nextPast = [...past, current];
      past = nextPast.length > maxSteps ? nextPast.slice(nextPast.length - maxSteps) : nextPast;
      current = next;
      future = [];
      activeCoalescingKey = coalesceKey || null;
      lastCoalescedAt = coalesceKey ? nowMs : 0;
      return current;
    },
    endCoalescedCommit() {
      activeCoalescingKey = null;
      lastCoalescedAt = 0;
    },
    undo() {
      if (!past.length) return current;
      future = [current, ...future].slice(0, maxSteps);
      current = past[past.length - 1];
      past = past.slice(0, -1);
      activeCoalescingKey = null;
      lastCoalescedAt = 0;
      return current;
    },
    redo() {
      if (!future.length) return current;
      const nextPast = [...past, current];
      past = nextPast.length > maxSteps ? nextPast.slice(nextPast.length - maxSteps) : nextPast;
      current = future[0];
      future = future.slice(1);
      activeCoalescingKey = null;
      lastCoalescedAt = 0;
      return current;
    },
    reset(next) {
      past = [];
      future = [];
      current = next;
      activeCoalescingKey = null;
      lastCoalescedAt = 0;
      return current;
    },
  };

  return api;
}

/**
 * Normalized serialized dirty check so undo back to saved state clears `isDirty`
 * cleanly instead of leaving phantom unsaved warnings.
 */
export function serializeCanonicalDocument(doc: unknown): string {
  return JSON.stringify(doc);
}

export function isDocumentDirty(current: unknown, baseline: unknown): boolean {
  return serializeCanonicalDocument(current) !== serializeCanonicalDocument(baseline);
}

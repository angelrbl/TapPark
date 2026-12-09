import type {
  CreateParkingInput,
  ParkingState,
  UpdateParkingInput,
} from './types';

export const TOKEN_STORAGE_KEY = 'tappark_token';
export const CACHED_STATE_KEY = 'tappark_cached_state';
export const PENDING_OP_KEY = 'tappark_pending_op';

export type PendingOperation =
  | { kind: 'create'; payload: CreateParkingInput; queuedAt: string }
  | { kind: 'update'; payload: UpdateParkingInput; queuedAt: string }
  | { kind: 'clear'; queuedAt: string };

function getDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadStoredToken(storage = getDefaultStorage()): string | null {
  if (!storage) return null;
  const value = storage.getItem(TOKEN_STORAGE_KEY);
  return value && value.trim().length > 0 ? value.trim() : null;
}

export function saveStoredToken(token: string, storage = getDefaultStorage()): void {
  if (!storage) return;
  storage.setItem(TOKEN_STORAGE_KEY, token.trim());
}

export function clearStoredToken(storage = getDefaultStorage()): void {
  if (!storage) return;
  storage.removeItem(TOKEN_STORAGE_KEY);
}

export function loadCachedState(storage = getDefaultStorage()): ParkingState | null {
  if (!storage) return null;
  const raw = storage.getItem(CACHED_STATE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ParkingState;
  } catch {
    return null;
  }
}

export function saveCachedState(
  state: ParkingState,
  storage = getDefaultStorage(),
): void {
  if (!storage) return;
  storage.setItem(CACHED_STATE_KEY, JSON.stringify(state));
}

export function loadPendingOp(storage = getDefaultStorage()): PendingOperation | null {
  if (!storage) return null;
  const raw = storage.getItem(PENDING_OP_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PendingOperation;
  } catch {
    return null;
  }
}

export function clearPendingOp(storage = getDefaultStorage()): void {
  if (!storage) return;
  storage.removeItem(PENDING_OP_KEY);
}

/**
 * Queues an offline mutation, coalescing follow-up note/pin edits into a
 * pending 'create' so a single underground scan + notes edit syncs cleanly.
 */
export function queuePendingOp(
  op: PendingOperation,
  storage = getDefaultStorage(),
): PendingOperation {
  if (!storage) return op;

  const existing = loadPendingOp(storage);
  let nextOp = op;

  if (existing?.kind === 'create' && op.kind === 'update') {
    nextOp = {
      kind: 'create',
      payload: {
        ...existing.payload,
        ...op.payload,
        clientUpdatedAt: op.queuedAt,
      },
      queuedAt: op.queuedAt,
    };
  } else if (existing?.kind === 'update' && op.kind === 'update') {
    nextOp = {
      kind: 'update',
      payload: { ...existing.payload, ...op.payload },
      queuedAt: op.queuedAt,
    };
  }

  storage.setItem(PENDING_OP_KEY, JSON.stringify(nextOp));
  return nextOp;
}

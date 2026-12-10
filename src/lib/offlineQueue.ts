import type {
  CreateParkingInput,
  ParkingSpot,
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
    const parsed = JSON.parse(raw) as Partial<PendingOperation>;
    if (
      parsed &&
      (parsed.kind === 'create' || parsed.kind === 'update' || parsed.kind === 'clear') &&
      typeof parsed.queuedAt === 'string'
    ) {
      return parsed as PendingOperation;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPendingOp(storage = getDefaultStorage()): void {
  if (!storage) return;
  storage.removeItem(PENDING_OP_KEY);
}

/**
 * Returns true if the patch contains at least one field value that differs
 * from the currently active spot.
 */
export function hasSpotChanges(
  current: ParkingSpot,
  patch: UpdateParkingInput,
): boolean {
  if ('lat' in patch && patch.lat !== current.lat) return true;
  if ('lng' in patch && patch.lng !== current.lng) return true;
  if ('accuracyMeters' in patch && patch.accuracyMeters !== current.accuracyMeters) {
    return true;
  }
  if ('locationSource' in patch && patch.locationSource !== current.locationSource) {
    return true;
  }
  if ('floor' in patch && (patch.floor ?? null) !== (current.floor ?? null)) {
    return true;
  }
  if ('zone' in patch && (patch.zone ?? null) !== (current.zone ?? null)) {
    return true;
  }
  if (
    'spotNumber' in patch &&
    (patch.spotNumber ?? null) !== (current.spotNumber ?? null)
  ) {
    return true;
  }
  if ('notes' in patch && (patch.notes ?? '') !== (current.notes ?? '')) return true;
  if (
    'meterExpiresAt' in patch &&
    (patch.meterExpiresAt ?? null) !== (current.meterExpiresAt ?? null)
  ) {
    return true;
  }
  return false;
}

/**
 * Determines whether a queued offline operation is already reflected on the
 * server, empty, or superseded by a newer server parking session.
 */
export function isPendingOpRedundant(
  op: PendingOperation,
  serverState: ParkingState,
): boolean {
  const current = serverState.current;
  const opMs = Date.parse(op.queuedAt);

  if (op.kind === 'clear') {
    if (!current) return true;
    const parkedMs = Date.parse(current.parkedAt);
    return !Number.isNaN(opMs) && !Number.isNaN(parkedMs) && parkedMs > opMs;
  }

  if (op.kind === 'create') {
    if (!current) return false;
    const createMs = Date.parse(op.payload.clientUpdatedAt ?? op.queuedAt);
    const serverUpdatedMs = Date.parse(current.updatedAt);
    return (
      !Number.isNaN(createMs) &&
      !Number.isNaN(serverUpdatedMs) &&
      serverUpdatedMs >= createMs
    );
  }

  if (!current) return true;
  if (Object.keys(op.payload).length === 0) return true;

  const parkedMs = Date.parse(current.parkedAt);
  if (!Number.isNaN(opMs) && !Number.isNaN(parkedMs) && parkedMs > opMs) {
    return true;
  }

  return !hasSpotChanges(current, op.payload);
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

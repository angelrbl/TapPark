import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Redis } from '@upstash/redis';
import type {
  CreateParkingInput,
  ParkingSpot,
  ParkingState,
  UpdateParkingInput,
} from './types';

const REDIS_STATE_KEY = 'tappark:state';
const DEV_STORE_FILENAME = '.tappark-dev-store.json';

export const EMPTY_PARKING_STATE: ParkingState = {
  current: null,
  previous: null,
};

export interface ParkingStoreBackend {
  readonly kind: 'upstash' | 'local-dev' | 'memory';
  readState(): Promise<ParkingState>;
  writeState(state: ParkingState): Promise<void>;
}

export interface SaveSpotResult {
  state: ParkingState;
  staleIgnored: boolean;
}

export interface UndoResult {
  state: ParkingState;
  restored: boolean;
}

function normalizeState(raw: unknown): ParkingState {
  if (!raw) return { ...EMPTY_PARKING_STATE };
  const parsed = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
  if (typeof parsed !== 'object' || parsed === null) {
    return { ...EMPTY_PARKING_STATE };
  }
  const obj = parsed as Partial<ParkingState>;
  return {
    current: obj.current ?? null,
    previous: obj.previous ?? null,
  };
}

class UpstashBackend implements ParkingStoreBackend {
  readonly kind = 'upstash' as const;
  private readonly redis: Redis;

  constructor(url: string, token: string) {
    this.redis = new Redis({ url, token });
  }

  async readState(): Promise<ParkingState> {
    const raw = await this.redis.get<unknown>(REDIS_STATE_KEY);
    return normalizeState(raw);
  }

  async writeState(state: ParkingState): Promise<void> {
    await this.redis.set(REDIS_STATE_KEY, state);
  }
}

class LocalDevFileBackend implements ParkingStoreBackend {
  readonly kind = 'local-dev' as const;
  private readonly filePath: string;

  constructor(filePath = path.join(process.cwd(), DEV_STORE_FILENAME)) {
    this.filePath = filePath;
  }

  async readState(): Promise<ParkingState> {
    try {
      const content = await fs.readFile(this.filePath, 'utf8');
      return normalizeState(content);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { ...EMPTY_PARKING_STATE };
      }
      throw error;
    }
  }

  async writeState(state: ParkingState): Promise<void> {
    await fs.writeFile(this.filePath, JSON.stringify(state, null, 2), 'utf8');
  }
}

export class MemoryParkingBackend implements ParkingStoreBackend {
  readonly kind = 'memory' as const;
  private state: ParkingState;

  constructor(initial: ParkingState = EMPTY_PARKING_STATE) {
    this.state = normalizeState(initial);
  }

  async readState(): Promise<ParkingState> {
    return structuredClone(this.state);
  }

  async writeState(state: ParkingState): Promise<void> {
    this.state = structuredClone(state);
  }
}

export function resolveUpstashCredentials(
  env: Record<string, string | undefined> = process.env,
): { url: string; token: string } | null {
  const directPairs: Array<[string, string]> = [
    ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'],
    ['KV_REST_API_URL', 'KV_REST_API_TOKEN'],
  ];

  for (const [urlKey, tokenKey] of directPairs) {
    const url = env[urlKey]?.trim();
    const token = env[tokenKey]?.trim();
    if (url && token) {
      return { url, token };
    }
  }

  for (const key of Object.keys(env)) {
    let tokenKey: string | null = null;
    if (key.endsWith('_REST_API_URL')) {
      tokenKey = `${key.slice(0, -'_REST_API_URL'.length)}_REST_API_TOKEN`;
    } else if (key.endsWith('_REDIS_REST_URL')) {
      tokenKey = `${key.slice(0, -'_REDIS_REST_URL'.length)}_REDIS_REST_TOKEN`;
    }
    if (!tokenKey) continue;

    const url = env[key]?.trim();
    const token = env[tokenKey]?.trim();
    if (url && token && url.startsWith('https://')) {
      return { url, token };
    }
  }

  return null;
}

const MISSING_UPSTASH_ERROR =
  'Missing Upstash Redis REST credentials (UPSTASH_REDIS_REST_URL or KV_REST_API_URL) in production.';

export function getStorageServerErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message === MISSING_UPSTASH_ERROR) {
    return 'Storage backend is not configured on the server (missing Redis REST env vars).';
  }
  return fallback;
}

export function resolveStorageBackend(): ParkingStoreBackend {
  const creds = resolveUpstashCredentials();

  if (creds) {
    return new UpstashBackend(creds.url, creds.token);
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(MISSING_UPSTASH_ERROR);
  }

  return new LocalDevFileBackend();
}

export function createParkingRepository(backend = resolveStorageBackend()) {
  return {
    backendKind: backend.kind,

    async getState(): Promise<ParkingState> {
      return backend.readState();
    },

    async saveNewSpot(input: CreateParkingInput): Promise<SaveSpotResult> {
      const state = await backend.readState();

      if (input.clientUpdatedAt && state.current) {
        const incomingMs = Date.parse(input.clientUpdatedAt);
        const currentMs = Date.parse(state.current.updatedAt);
        if (!Number.isNaN(incomingMs) && !Number.isNaN(currentMs) && incomingMs < currentMs) {
          return { state, staleIgnored: true };
        }
      }

      const nowIso = new Date().toISOString();
      const newSpot: ParkingSpot = {
        id: randomUUID(),
        lat: input.lat,
        lng: input.lng,
        accuracyMeters: input.accuracyMeters,
        locationSource: input.locationSource,
        floor: input.floor,
        zone: input.zone,
        spotNumber: input.spotNumber,
        notes: input.notes,
        meterExpiresAt: input.meterExpiresAt,
        parkedAt: input.parkedAt ?? nowIso,
        updatedAt: input.clientUpdatedAt ?? nowIso,
      };

      const nextState: ParkingState = {
        current: newSpot,
        previous: state.current,
      };
      await backend.writeState(nextState);
      return { state: nextState, staleIgnored: false };
    },

    async updateCurrentSpot(patch: UpdateParkingInput): Promise<ParkingState | null> {
      const state = await backend.readState();
      if (!state.current) {
        return null;
      }

      const nextLat = patch.lat !== undefined ? patch.lat : state.current.lat;
      const nextLng = patch.lng !== undefined ? patch.lng : state.current.lng;
      const hasCoords = nextLat !== null && nextLng !== null;

      let nextSource = patch.locationSource ?? state.current.locationSource;
      if (!hasCoords) {
        nextSource = 'underground_no_gps';
      } else if (!patch.locationSource && state.current.locationSource === 'underground_no_gps') {
        nextSource = 'manual_pin';
      }

      const nextAccuracy =
        patch.accuracyMeters !== undefined
          ? patch.accuracyMeters
          : hasCoords
            ? state.current.accuracyMeters
            : null;

      const updatedSpot: ParkingSpot = {
        ...state.current,
        lat: nextLat,
        lng: nextLng,
        accuracyMeters: nextAccuracy,
        locationSource: nextSource,
        floor: patch.floor !== undefined ? patch.floor : state.current.floor,
        zone: patch.zone !== undefined ? patch.zone : state.current.zone,
        spotNumber:
          patch.spotNumber !== undefined ? patch.spotNumber : state.current.spotNumber,
        notes: patch.notes !== undefined ? patch.notes : state.current.notes,
        meterExpiresAt:
          patch.meterExpiresAt !== undefined
            ? patch.meterExpiresAt
            : state.current.meterExpiresAt,
        updatedAt: new Date().toISOString(),
      };

      const nextState: ParkingState = {
        current: updatedSpot,
        previous: state.previous,
      };
      await backend.writeState(nextState);
      return nextState;
    },

    async undoLastChange(): Promise<UndoResult> {
      const state = await backend.readState();
      if (!state.previous) {
        return { state, restored: false };
      }
      const nextState: ParkingState = {
        current: state.previous,
        previous: null,
      };
      await backend.writeState(nextState);
      return { state: nextState, restored: true };
    },

    async clearCurrentSpot(): Promise<ParkingState> {
      const state = await backend.readState();
      if (!state.current) {
        return state;
      }
      const nextState: ParkingState = {
        current: null,
        previous: state.current,
      };
      await backend.writeState(nextState);
      return nextState;
    },
  };
}

'use client';

import {
  CalendarPlus,
  Check,
  Clock,
  Compass,
  Lock,
  MapPin,
  Navigation,
  Nfc,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  WifiOff,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  buildAppleMapsUrl,
  buildGoogleMapsUrl,
  estimateWalkMinutes,
  formatDistance,
  formatRelativeTime,
  haversineDistanceMeters,
} from '@/lib/geo';
import { buildMeterReminderIcs } from '@/lib/ics';
import {
  clearPendingOp,
  clearStoredToken,
  hasSpotChanges,
  isPendingOpRedundant,
  loadCachedState,
  loadPendingOp,
  loadStoredToken,
  queuePendingOp,
  saveCachedState,
  saveStoredToken,
  type PendingOperation,
} from '@/lib/offlineQueue';
import type {
  Coordinates,
  CreateParkingInput,
  ParkingSpot,
  ParkingState,
  UpdateParkingInput,
} from '@/lib/types';
import NfcSetupModal from './NfcSetupModal';
import NotesSheet from './NotesSheet';

const ParkingMap = dynamic(() => import('./ParkingMap'), {
  ssr: false,
  loading: () => (
    <div className="flex h-64 w-full items-center justify-center rounded-2xl border border-[#D8D5CD] bg-[#EAE8E1] text-xs font-medium text-[#5C6066]">
      Loading map...
    </div>
  ),
});

function formatMeterCountdown(expiresAt: string, nowMs: number) {
  const diffMs = Date.parse(expiresAt) - nowMs;
  if (Number.isNaN(diffMs)) return null;
  const totalMinutes = Math.round(Math.abs(diffMs) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const span = hours > 0 ? `${hours}h ${mins}m` : `${Math.max(1, mins)}m`;

  if (diffMs <= 0) {
    return { label: `Expired ${span} ago`, tone: 'expired' as const };
  }
  if (diffMs <= 15 * 60_000) {
    return { label: `${span} left`, tone: 'urgent' as const };
  }
  return { label: `${span} left`, tone: 'ok' as const };
}

async function apiRequest<T>(
  url: string,
  token: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-tappark-token': token,
      ...(options.headers ?? {}),
    },
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;

  if (!response.ok) {
    const err = new Error(data.error || `Request failed (${response.status})`) as Error & {
      status?: number;
    };
    err.status = response.status;
    throw err;
  }

  return data;
}

function isNetworkOrOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const status = (err as { status?: number } | null)?.status;
  return status === undefined;
}

function describePendingOp(op: PendingOperation): string {
  if (op.kind === 'create') return 'Queued spot ready to sync.';
  if (op.kind === 'clear') return 'Queued spot removal ready to sync.';
  return 'Queued parking notes ready to sync.';
}

function subscribeOnlineStatus(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

export default function TapParkApp() {
  const [token, setToken] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [state, setState] = useState<ParkingState>({ current: null, previous: null });
  const isOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    () => navigator.onLine,
    () => true,
  );
  const [pendingOp, setPendingOp] = useState<PendingOperation | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const [isLocatingPark, setIsLocatingPark] = useState(false);
  const [showNotesSheet, setShowNotesSheet] = useState(false);
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [isSavingNotes, setIsSavingNotes] = useState(false);

  const [isEditingPin, setIsEditingPin] = useState(false);
  const [draftPin, setDraftPin] = useState<Coordinates | null>(null);

  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [isLocatingUser, setIsLocatingUser] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    canUndo?: boolean;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const parkAttemptRef = useRef(0);
  const initialActionRef = useRef<string | null>(null);
  const initialActionHandledRef = useRef(false);
  const prevOnlineRef = useRef(true);

  const updateLocalState = useCallback((next: ParkingState) => {
    setState(next);
    saveCachedState(next);
  }, []);

  const flushPendingOperation = useCallback(
    async (
      activeToken: string,
      options: { announce?: boolean } = {},
    ): Promise<'synced' | 'redundant' | 'none' | 'unauthorized' | 'failed'> => {
      const pending = loadPendingOp();
      if (!pending) {
        setPendingOp(null);
        return 'none';
      }
      if (!navigator.onLine) {
        if (options.announce) {
          setToast({ message: 'Still offline — reconnect to sync.' });
        }
        return 'failed';
      }

      setIsSyncing(true);
      try {
        const latest = await apiRequest<{ state: ParkingState }>(
          '/api/parking',
          activeToken,
        );

        if (isPendingOpRedundant(pending, latest.state)) {
          clearPendingOp();
          setPendingOp(null);
          updateLocalState(latest.state);
          setAuthError(null);
          if (options.announce) {
            setToast({ message: 'Already up to date — cleared stale queue.' });
          }
          return 'redundant';
        }

        if (pending.kind === 'create') {
          const res = await apiRequest<{ state: ParkingState }>(
            '/api/parking',
            activeToken,
            {
              method: 'POST',
              body: JSON.stringify(pending.payload),
            },
          );
          updateLocalState(res.state);
        } else if (pending.kind === 'update') {
          const res = await apiRequest<{ state: ParkingState }>(
            '/api/parking',
            activeToken,
            {
              method: 'PATCH',
              body: JSON.stringify(pending.payload),
            },
          );
          updateLocalState(res.state);
        } else if (pending.kind === 'clear') {
          const res = await apiRequest<{ state: ParkingState }>(
            '/api/parking',
            activeToken,
            { method: 'DELETE' },
          );
          updateLocalState(res.state);
        }

        clearPendingOp();
        setPendingOp(null);
        setAuthError(null);
        if (options.announce) {
          setToast({ message: 'Offline changes synced.' });
        }
        return 'synced';
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401) {
          clearStoredToken();
          setToken(null);
          setAuthError('Access key is invalid or was rotated.');
          return 'unauthorized';
        }
        if (status === 400 || status === 404 || status === 409) {
          clearPendingOp();
          setPendingOp(null);
          if (options.announce) {
            setToast({
              message:
                err instanceof Error
                  ? `Cleared invalid queued change (${err.message}).`
                  : 'Cleared invalid queued change.',
            });
          }
          return 'redundant';
        }
        if (options.announce) {
          setToast({
            message:
              err instanceof Error ? `Sync failed: ${err.message}` : 'Sync failed.',
          });
        }
        return 'failed';
      } finally {
        setIsSyncing(false);
      }
    },
    [updateLocalState],
  );

  const fetchLatestState = useCallback(
    async (activeToken: string) => {
      if (loadPendingOp()) {
        const outcome = await flushPendingOperation(activeToken);
        return outcome !== 'unauthorized';
      }

      setIsSyncing(true);
      try {
        const res = await apiRequest<{ state: ParkingState }>(
          '/api/parking',
          activeToken,
        );
        updateLocalState(res.state);
        setAuthError(null);
        return true;
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401) {
          clearStoredToken();
          setToken(null);
          setAuthError('Invalid access key. Please check your NFC link or key.');
          return false;
        }
        if (!isNetworkOrOfflineError(err)) {
          setToast({
            message:
              err instanceof Error
                ? err.message
                : 'Failed to load parking location from server.',
          });
        }
        return true;
      } finally {
        setIsSyncing(false);
      }
    },
    [flushPendingOperation, updateLocalState],
  );

  const commitNewSpot = useCallback(
    async (activeToken: string, input: CreateParkingInput) => {
      const nowIso = new Date().toISOString();
      const payload: CreateParkingInput = {
        ...input,
        parkedAt: input.parkedAt ?? nowIso,
        clientUpdatedAt: input.clientUpdatedAt ?? nowIso,
      };

      const optimisticSpot: ParkingSpot = {
        id: `local-${Date.now()}`,
        lat: payload.lat,
        lng: payload.lng,
        accuracyMeters: payload.accuracyMeters,
        locationSource: payload.locationSource,
        floor: payload.floor,
        zone: payload.zone,
        spotNumber: payload.spotNumber,
        notes: payload.notes,
        meterExpiresAt: payload.meterExpiresAt,
        parkedAt: payload.parkedAt ?? nowIso,
        updatedAt: payload.clientUpdatedAt ?? nowIso,
      };

      try {
        if (!navigator.onLine) {
          throw new Error('offline');
        }
        const res = await apiRequest<{ state: ParkingState }>(
          '/api/parking',
          activeToken,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
        );
        updateLocalState(res.state);
        clearPendingOp();
        setPendingOp(null);
        setToast({
          message:
            payload.lat !== null
              ? 'Location saved.'
              : 'Saved underground spot (no GPS).',
          canUndo: Boolean(res.state.previous),
        });
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401) {
          clearStoredToken();
          setToken(null);
          setAuthError('Access key expired or invalid.');
          return;
        }
        if (!isNetworkOrOfflineError(err)) {
          setToast({
            message:
              err instanceof Error
                ? `Could not save: ${err.message}`
                : 'Could not save location.',
          });
          return;
        }
        const queued = queuePendingOp({
          kind: 'create',
          payload,
          queuedAt: nowIso,
        });
        setPendingOp(queued);
        const hadPrevious = Boolean(loadCachedState()?.current);
        setState((prev) => {
          const next: ParkingState = {
            current: optimisticSpot,
            previous: prev.current,
          };
          saveCachedState(next);
          return next;
        });
        setToast({
          message: 'Saved offline — will sync when signal returns.',
          canUndo: hadPrevious,
        });
      }

      setIsEditingPin(false);
      setDraftPin(null);
    },
    [updateLocalState],
  );

  const startParkFlow = useCallback(
    (activeToken: string) => {
      const attemptId = ++parkAttemptRef.current;
      setIsLocatingPark(true);

      const finishWithCoords = (
        lat: number | null,
        lng: number | null,
        accuracyMeters: number | null,
        source: CreateParkingInput['locationSource'],
      ) => {
        if (parkAttemptRef.current !== attemptId) return;
        setIsLocatingPark(false);
        void commitNewSpot(activeToken, {
          lat,
          lng,
          accuracyMeters,
          locationSource: source,
          floor: null,
          zone: null,
          spotNumber: null,
          notes: '',
          meterExpiresAt: null,
        });
      };

      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        finishWithCoords(null, null, null, 'underground_no_gps');
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          finishWithCoords(
            Number(pos.coords.latitude.toFixed(6)),
            Number(pos.coords.longitude.toFixed(6)),
            Math.round(pos.coords.accuracy),
            'gps',
          );
        },
        () => {
          finishWithCoords(null, null, null, 'underground_no_gps');
        },
        {
          enableHighAccuracy: true,
          timeout: 5000,
          maximumAge: 10_000,
        },
      );
    },
    [commitNewSpot],
  );

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    const params = new URLSearchParams(window.location.search);
    const urlKey = params.get('key')?.trim() || null;
    const action = params.get('action');

    if (action && !initialActionRef.current) {
      initialActionRef.current = action;
    }

    if (urlKey || action) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const activeToken = urlKey || loadStoredToken();
    if (urlKey) {
      saveStoredToken(urlKey);
    }

    let cancelled = false;

    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setPendingOp(loadPendingOp());

      const cached = loadCachedState();
      if (cached) {
        setState(cached);
      }

      if (!activeToken) {
        setIsCheckingAuth(false);
        return;
      }

      setToken(activeToken);
      setIsCheckingAuth(false);

      // On NFC scan (?action=park), start GPS lock & save immediately without
      // waiting for an extra GET round-trip first.
      if (initialActionRef.current === 'park' && !initialActionHandledRef.current) {
        initialActionHandledRef.current = true;
        startParkFlow(activeToken);
        return;
      }

      await fetchLatestState(activeToken);
    });

    return () => {
      cancelled = true;
    };
  }, [fetchLatestState, startParkFlow]);

  useEffect(() => {
    const cameOnline = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;
    if (cameOnline && token) {
      void fetchLatestState(token);
    }
  }, [isOnline, token, fetchLatestState]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  async function handleUnlockSubmit(event: React.FormEvent) {
    event.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) return;
    setAuthError(null);
    setIsCheckingAuth(true);
    try {
      const res = await apiRequest<{ state: ParkingState }>('/api/parking', candidate);
      saveStoredToken(candidate);
      setToken(candidate);
      setTokenInput('');
      updateLocalState(res.state);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid access key.');
    } finally {
      setIsCheckingAuth(false);
    }
  }

  async function handleSaveNotes(patch: UpdateParkingInput) {
    if (!token || !state.current) return;
    if (!hasSpotChanges(state.current, patch)) {
      setShowNotesSheet(false);
      return;
    }

    setIsSavingNotes(true);
    const nowIso = new Date().toISOString();

    const optimisticSpot: ParkingSpot = {
      ...state.current,
      ...patch,
      updatedAt: nowIso,
    };

    try {
      if (!navigator.onLine) {
        throw new Error('offline');
      }
      const res = await apiRequest<{ state: ParkingState }>('/api/parking', token, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      updateLocalState(res.state);
      setShowNotesSheet(false);
      setToast({ message: 'Parking details updated.' });
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 401) {
        clearStoredToken();
        setToken(null);
        setShowNotesSheet(false);
        setAuthError('Access key invalid.');
        return;
      }
      if (!isNetworkOrOfflineError(err)) {
        throw err;
      }
      const queued = queuePendingOp({
        kind: 'update',
        payload: patch,
        queuedAt: nowIso,
      });
      setPendingOp(queued);
      updateLocalState({ ...state, current: optimisticSpot });
      setShowNotesSheet(false);
      setToast({ message: 'Notes saved offline — will sync when online.' });
    } finally {
      setIsSavingNotes(false);
    }
  }

  async function handleSaveDraggedPin() {
    if (!draftPin) return;
    try {
      await handleSaveNotes({
        lat: draftPin.lat,
        lng: draftPin.lng,
        accuracyMeters: null,
        locationSource: 'manual_pin',
      });
      setIsEditingPin(false);
      setDraftPin(null);
    } catch (err) {
      setToast({
        message:
          err instanceof Error ? `Could not save pin: ${err.message}` : 'Could not save pin.',
      });
    }
  }

  async function handleUndo() {
    if (!token) return;
    try {
      const res = await apiRequest<{ state: ParkingState }>(
        '/api/parking/undo',
        token,
        { method: 'POST' },
      );
      updateLocalState(res.state);
      clearPendingOp();
      setPendingOp(null);
      setToast({ message: 'Previous spot restored.' });
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : 'Could not undo right now.',
      });
    }
  }

  async function handleClearSpot() {
    if (!token || !state.current) return;
    const nowIso = new Date().toISOString();
    try {
      if (!navigator.onLine) {
        throw new Error('offline');
      }
      const res = await apiRequest<{ state: ParkingState }>('/api/parking', token, {
        method: 'DELETE',
      });
      updateLocalState(res.state);
      setToast({
        message: 'Parking spot cleared.',
        canUndo: Boolean(res.state.previous),
      });
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 401) {
        clearStoredToken();
        setToken(null);
        setAuthError('Access key expired or invalid.');
        return;
      }
      if (!isNetworkOrOfflineError(err)) {
        setToast({
          message:
            err instanceof Error
              ? `Could not clear spot: ${err.message}`
              : 'Could not clear spot.',
        });
        return;
      }
      const queued = queuePendingOp({ kind: 'clear', queuedAt: nowIso });
      setPendingOp(queued);
      updateLocalState({ current: null, previous: state.current });
      setToast({
        message: 'Cleared offline — will sync when online.',
        canUndo: true,
      });
    }
  }

  async function handleDiscardPendingOp() {
    clearPendingOp();
    setPendingOp(null);
    if (token && navigator.onLine) {
      await fetchLatestState(token);
    }
    setToast({ message: 'Discarded unsynced local changes.' });
  }

  function handleLocateUser() {
    if (!('geolocation' in navigator)) return;
    setIsLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setIsLocatingUser(false);
      },
      () => {
        setIsLocatingUser(false);
        setToast({ message: 'Could not read your current position.' });
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 15_000 },
    );
  }

  function handleDownloadCurrentIcs(spot: ParkingSpot) {
    if (!spot.meterExpiresAt) return;
    const content = buildMeterReminderIcs({
      expiresAt: spot.meterExpiresAt,
      floor: spot.floor,
      zone: spot.zone,
      spotNumber: spot.spotNumber,
      notes: spot.notes,
    });
    const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tappark-meter-reminder.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const spot = state.current;
  const activePin: Coordinates | null = useMemo(() => {
    if (draftPin) return draftPin;
    if (spot?.lat != null && spot?.lng != null) {
      return { lat: spot.lat, lng: spot.lng };
    }
    return null;
  }, [draftPin, spot]);

  const distanceMeters = useMemo(() => {
    if (!activePin || !userCoords) return null;
    return haversineDistanceMeters(userCoords, activePin);
  }, [activePin, userCoords]);

  const meterStatus = spot?.meterExpiresAt
    ? formatMeterCountdown(spot.meterExpiresAt, nowMs)
    : null;

  if (isCheckingAuth) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
        <p className="text-sm font-medium text-[#5C6066]">Loading TapPark...</p>
      </main>
    );
  }

  if (!token) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
        <div className="rounded-2xl border border-[#DFDDD6] bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-[#ECEAE3] pb-3.5">
            <h1 className="text-xl font-bold tracking-tight text-[#111315]">TapPark</h1>
            <span className="rounded-md bg-[#F4F3EF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#5C6066]">
              PRIVATE
            </span>
          </div>
          <p className="text-sm leading-relaxed text-[#5C6066]">
            Enter your private access key once, or scan your car&apos;s NFC sticker to
            connect this phone.
          </p>

          <form onSubmit={handleUnlockSubmit} className="mt-5 space-y-3">
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Access key"
              className="w-full rounded-xl border border-[#DFDDD6] bg-[#F8F7F4] px-3.5 py-3 text-sm text-[#111315] placeholder:text-[#8E929A] focus:border-[#0B5FFF] focus:bg-white focus:outline-none"
            />
            {authError && (
              <p className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={!tokenInput.trim()}
              className="w-full rounded-xl bg-[#111315] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#26292E] disabled:opacity-40"
            >
              Unlock
            </button>
          </form>
        </div>
      </main>
    );
  }

  const bayCells = [
    spot?.floor ? { label: 'FLOOR', value: spot.floor } : null,
    spot?.zone ? { label: 'ZONE', value: spot.zone } : null,
    spot?.spotNumber ? { label: 'SPOT', value: spot.spotNumber } : null,
  ].filter((cell): cell is { label: string; value: string } => cell !== null);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-4 pb-10 pt-4">
      <header className="mb-4 flex items-center justify-between">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-xl font-bold tracking-tight text-[#111315]">TapPark</h1>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7078]">
            <span
              className={`h-2 w-2 rounded-full ${
                !isOnline
                  ? 'bg-[#D97706]'
                  : pendingOp
                    ? 'bg-[#D97706]'
                    : isSyncing
                      ? 'animate-pulse bg-[#0B5FFF]'
                      : 'bg-[#15803D]'
              }`}
            />
            {!isOnline
              ? 'Offline'
              : pendingOp
                ? 'Queued'
                : isSyncing
                  ? 'Syncing'
                  : 'Synced'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void fetchLatestState(token)}
            className="rounded-lg border border-[#DFDDD6] bg-white p-2 text-[#4A4E55] transition hover:bg-[#F8F7F4] hover:text-[#111315]"
            aria-label="Refresh parking location"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setShowSetupModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDDD6] bg-white px-2.5 py-2 text-xs font-semibold text-[#111315] transition hover:bg-[#F8F7F4]"
          >
            <Nfc className="h-3.5 w-3.5 text-[#0B5FFF]" />
            NFC
          </button>
          <button
            type="button"
            onClick={() => {
              clearStoredToken();
              setToken(null);
            }}
            className="rounded-lg border border-[#DFDDD6] bg-white p-2 text-[#6B7078] transition hover:bg-[#F8F7F4] hover:text-[#111315]"
            aria-label="Lock app"
            title="Lock app"
          >
            <Lock className="h-4 w-4" />
          </button>
        </div>
      </header>

      {(!isOnline || pendingOp) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
          <span className="inline-flex items-center gap-2 font-medium">
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            {pendingOp
              ? isOnline
                ? describePendingOp(pendingOp)
                : 'Offline — changes queued on this phone.'
              : 'Offline mode.'}
          </span>
          {pendingOp && (
            <div className="flex items-center gap-1.5">
              {isOnline && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void flushPendingOperation(token, { announce: true })}
                  className="shrink-0 rounded-md bg-[#111315] px-2.5 py-1 font-semibold text-white disabled:opacity-50"
                >
                  {isSyncing ? 'Syncing...' : 'Sync'}
                </button>
              )}
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void handleDiscardPendingOp()}
                className="shrink-0 rounded-md border border-[#F59E0B]/50 bg-white px-2 py-1 font-semibold text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50"
              >
                Discard
              </button>
            </div>
          )}
        </div>
      )}

      {isLocatingPark && (
        <div className="mb-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#1E3A8A]">
                Saving your location...
              </p>
              <p className="mt-0.5 text-xs text-[#3B82F6]">
                Underground with no GPS? Save immediately without waiting.
              </p>
            </div>
            <Compass className="h-4 w-4 shrink-0 animate-spin text-[#0B5FFF]" />
          </div>
          <button
            type="button"
            onClick={() => {
              parkAttemptRef.current += 1;
              setIsLocatingPark(false);
              void commitNewSpot(token, {
                lat: null,
                lng: null,
                accuracyMeters: null,
                locationSource: 'underground_no_gps',
                floor: null,
                zone: null,
                spotNumber: null,
                notes: '',
                meterExpiresAt: null,
              });
            }}
            className="mt-2.5 w-full rounded-lg bg-[#0B5FFF] px-3 py-2 text-xs font-semibold text-white hover:bg-[#094ED8]"
          >
            Save Underground Spot Now
          </button>
        </div>
      )}

      {toast && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-[#D8D5CD] bg-white px-3.5 py-2.5 text-xs font-medium text-[#111315] shadow-sm">
          <span className="inline-flex items-center gap-2">
            <Check className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
            {toast.message}
          </span>
          <div className="flex items-center gap-2">
            {toast.canUndo && state.previous && (
              <button
                type="button"
                onClick={() => void handleUndo()}
                className="inline-flex items-center gap-1 rounded-md border border-[#DFDDD6] bg-[#F8F7F4] px-2 py-1 text-xs font-semibold text-[#111315] hover:bg-[#ECEAE3]"
              >
                <RotateCcw className="h-3 w-3" />
                Undo
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[#8E929A] hover:text-[#111315]"
              aria-label="Dismiss notification"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {!spot ? (
        <section className="mt-2 flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#DFDDD6] bg-white p-7 text-center shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[#8E929A]">
            No Active Spot
          </p>
          <h2 className="mt-2 text-xl font-bold tracking-tight text-[#111315]">
            Ready When You Park
          </h2>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-[#5C6066]">
            Tap your NFC sticker inside the car to save your location automatically, or
            log your current spot manually.
          </p>

          <button
            type="button"
            disabled={isLocatingPark}
            onClick={() => startParkFlow(token)}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#094ED8] disabled:opacity-60"
          >
            <MapPin className="h-4 w-4" />
            Park Here Now
          </button>

          {state.previous && (
            <button
              type="button"
              onClick={() => void handleUndo()}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#5C6066] hover:text-[#111315]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore previous spot
            </button>
          )}
        </section>
      ) : (
        <div className="space-y-3">
          <section className="overflow-hidden rounded-2xl border border-[#DFDDD6] bg-white shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium tabular-nums text-[#5C6066]">
                    Parked {formatRelativeTime(spot.parkedAt, nowMs)}
                    {spot.locationSource === 'underground_no_gps'
                      ? ' · Underground (No GPS)'
                      : spot.locationSource === 'manual_pin'
                        ? ' · Manual pin'
                        : spot.accuracyMeters !== null
                          ? ` · ±${spot.accuracyMeters} m GPS`
                          : ''}
                  </p>
                  <h2 className="mt-1 text-lg font-bold tracking-tight text-[#111315]">
                    {activePin ? 'Car Location Saved' : 'Underground Spot Saved'}
                  </h2>
                  {distanceMeters !== null && (
                    <p className="mt-0.5 text-xs font-semibold tabular-nums text-[#0B5FFF]">
                      {formatDistance(distanceMeters)} away · ~
                      {estimateWalkMinutes(distanceMeters)} min walk
                    </p>
                  )}
                </div>

                {state.previous && (
                  <button
                    type="button"
                    onClick={() => void handleUndo()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#DFDDD6] bg-[#F8F7F4] px-2.5 py-1.5 text-xs font-semibold text-[#111315] hover:bg-[#ECEAE3]"
                    title="Restore previous parking spot"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Undo
                  </button>
                )}
              </div>

              {bayCells.length > 0 && (
                <div
                  className={`mt-3 grid divide-x divide-[#E5E3DC] overflow-hidden rounded-xl border border-[#E5E3DC] bg-[#F8F7F4] ${
                    bayCells.length === 1
                      ? 'grid-cols-1'
                      : bayCells.length === 2
                        ? 'grid-cols-2'
                        : 'grid-cols-3'
                  }`}
                >
                  {bayCells.map((cell) => (
                    <div key={cell.label} className="px-3 py-2">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                        {cell.label}
                      </p>
                      <p className="mt-0.5 truncate text-base font-bold tabular-nums text-[#111315]">
                        {cell.value}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {meterStatus && (
                <div
                  className={`mt-3 flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                    meterStatus.tone === 'expired'
                      ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                      : meterStatus.tone === 'urgent'
                        ? 'border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]'
                        : 'border-[#E5E3DC] bg-[#F8F7F4] text-[#111315]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums">
                    <Clock className="h-3.5 w-3.5" />
                    Meter: {meterStatus.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDownloadCurrentIcs(spot)}
                    className="inline-flex items-center gap-1 rounded-md border border-black/10 bg-white px-2 py-1 text-[11px] font-semibold text-[#111315] hover:bg-[#F4F3EF]"
                  >
                    <CalendarPlus className="h-3 w-3" />
                    Alert
                  </button>
                </div>
              )}
            </div>

            <div className="border-t border-[#ECEAE3] bg-[#FAF9F6] px-4 py-3">
              {spot.notes || bayCells.length > 0 || meterStatus ? (
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm leading-relaxed text-[#2A2D32]">
                    {spot.notes ? (
                      spot.notes
                    ) : (
                      <span className="text-[#8E929A]">
                        No extra note — tap Edit to add pillar or exit info.
                      </span>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowNotesSheet(true)}
                    className="shrink-0 rounded-lg border border-[#DFDDD6] bg-white px-2.5 py-1 text-xs font-semibold text-[#111315] hover:bg-[#F4F3EF]"
                  >
                    Edit
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowNotesSheet(true)}
                  className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#0B5FFF] hover:text-[#094ED8]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Plus className="h-4 w-4" />
                    Add floor, spot #, notes, or meter timer
                  </span>
                  <span className="text-[#8E929A]">Optional</span>
                </button>
              )}
            </div>
          </section>

          {(activePin || isEditingPin) && (
            <section className="space-y-2">
              <ParkingMap
                carCoords={activePin}
                accuracyMeters={
                  draftPin || spot.locationSource === 'manual_pin'
                    ? null
                    : spot.accuracyMeters
                }
                userCoords={userCoords}
                isEditingPin={isEditingPin}
                onPinChange={(coords) => setDraftPin(coords)}
              />

              <div className="flex items-center justify-between gap-2">
                {!isEditingPin ? (
                  <>
                    <button
                      type="button"
                      onClick={handleLocateUser}
                      disabled={isLocatingUser}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDDD6] bg-white px-3 py-1.5 text-xs font-semibold text-[#111315] hover:bg-[#F8F7F4]"
                    >
                      <Compass className="h-3.5 w-3.5 text-[#0B5FFF]" />
                      {isLocatingUser ? 'Locating...' : 'My Distance'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPin(activePin);
                        setIsEditingPin(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDDD6] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A4E55] hover:bg-[#F8F7F4] hover:text-[#111315]"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      Adjust Pin
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingPin(false);
                        setDraftPin(null);
                      }}
                      className="flex-1 rounded-xl border border-[#DFDDD6] bg-white px-3 py-2 text-xs font-semibold text-[#4A4E55]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!draftPin}
                      onClick={() => void handleSaveDraggedPin()}
                      className="flex-1 rounded-xl bg-[#0B5FFF] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      Save Pin Location
                    </button>
                  </>
                )}
              </div>
            </section>
          )}

          {!activePin && !isEditingPin && (
            <button
              type="button"
              onClick={() => setIsEditingPin(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#C7C4BA] bg-white/60 px-4 py-3 text-xs font-semibold text-[#4A4E55] hover:border-[#0B5FFF] hover:text-[#0B5FFF]"
            >
              <MapPin className="h-4 w-4" />
              Drop Garage Entrance Pin on Map
            </button>
          )}

          {activePin && (
            <div className="grid grid-cols-2 gap-2.5">
              <a
                href={buildAppleMapsUrl(activePin.lat, activePin.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-xl bg-[#111315] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#26292E]"
              >
                <Navigation className="h-4 w-4" />
                Apple Maps
              </a>
              <a
                href={buildGoogleMapsUrl(activePin.lat, activePin.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-xl border border-[#DFDDD6] bg-white px-4 py-3 text-sm font-semibold text-[#111315] transition hover:bg-[#F8F7F4]"
              >
                <Navigation className="h-4 w-4 text-[#0B5FFF]" />
                Google Maps
              </a>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isLocatingPark}
              onClick={() => startParkFlow(token)}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#094ED8] disabled:opacity-60"
            >
              <MapPin className="h-4 w-4" />
              Park Here Now
            </button>
            <button
              type="button"
              onClick={() => void handleClearSpot()}
              className="flex items-center justify-center gap-2 rounded-xl border border-[#DFDDD6] bg-white px-4 py-3 text-sm font-semibold text-[#4A4E55] transition hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
            >
              <Trash2 className="h-4 w-4" />
              Found Car
            </button>
          </div>
        </div>
      )}

      {showNotesSheet && spot && (
        <NotesSheet
          spot={spot}
          isSaving={isSavingNotes}
          onSave={handleSaveNotes}
          onClose={() => setShowNotesSheet(false)}
        />
      )}

      {showSetupModal && (
        <NfcSetupModal token={token} onClose={() => setShowSetupModal(false)} />
      )}
    </main>
  );
}

'use client';

import {
  AlertTriangle,
  CalendarPlus,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  Edit3,
  KeyRound,
  Lock,
  MapPin,
  Navigation,
  Nfc,
  RefreshCw,
  RotateCcw,
  Trash2,
  WifiOff,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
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
    <div className="flex h-64 w-full items-center justify-center rounded-2xl border border-slate-800 bg-slate-900 text-xs text-slate-400">
      Loading interactive map...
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
  const initialActionHandledRef = useRef(false);
  const prevOnlineRef = useRef(true);

  const updateLocalState = useCallback((next: ParkingState) => {
    setState(next);
    saveCachedState(next);
  }, []);

  const flushPendingOperation = useCallback(
    async (activeToken: string) => {
      const pending = loadPendingOp();
      if (!pending || !navigator.onLine) return;
      setIsSyncing(true);
      try {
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
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401) {
          clearStoredToken();
          setToken(null);
          setAuthError('Access key is invalid or was rotated.');
        } else if (status === 400 || status === 404) {
          clearPendingOp();
          setPendingOp(null);
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [updateLocalState],
  );

  const fetchLatestState = useCallback(
    async (activeToken: string) => {
      setIsSyncing(true);
      try {
        await flushPendingOperation(activeToken);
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
              ? 'New parking spot saved!'
              : 'Saved underground spot (no GPS). Add floor or pillar notes below.',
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
        const queued = queuePendingOp({
          kind: 'create',
          payload,
          queuedAt: nowIso,
        });
        setPendingOp(queued);
        let hadPrevious = false;
        setState((prev) => {
          hadPrevious = Boolean(prev.current);
          const next: ParkingState = {
            current: optimisticSpot,
            previous: prev.current,
          };
          saveCachedState(next);
          return next;
        });
        setToast({
          message: 'Saved on phone (offline) — will sync when signal returns.',
          canUndo: hadPrevious,
        });
      }

      setIsEditingPin(false);
      setDraftPin(null);
      setShowNotesSheet(true);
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
          timeout: 8000,
          maximumAge: 0,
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
      const valid = await fetchLatestState(activeToken);
      if (cancelled) return;
      setIsCheckingAuth(false);
      if (valid && action === 'park' && !initialActionHandledRef.current) {
        initialActionHandledRef.current = true;
        startParkFlow(activeToken);
      }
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
    await handleSaveNotes({
      lat: draftPin.lat,
      lng: draftPin.lng,
      accuracyMeters: null,
      locationSource: 'manual_pin',
    });
    setIsEditingPin(false);
    setDraftPin(null);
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
      setToast({ message: 'Previous parking spot restored.' });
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
        message: 'Spot cleared! Glad you found your car.',
        canUndo: Boolean(res.state.previous),
      });
    } catch {
      const queued = queuePendingOp({ kind: 'clear', queuedAt: nowIso });
      setPendingOp(queued);
      updateLocalState({ current: null, previous: state.current });
      setToast({
        message: 'Cleared locally (offline) — will sync when online.',
        canUndo: true,
      });
    }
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
        setToast({ message: 'Could not determine your current walking position.' });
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
        <div className="mb-3 flex h-14 w-14 animate-pulse items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <Car className="h-7 w-7" />
        </div>
        <p className="text-sm font-medium text-slate-300">Loading TapPark...</p>
      </main>
    );
  }

  if (!token) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
            <KeyRound className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">TapPark</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Enter your private access key once, or scan your car&apos;s NFC sticker to
            unlock your shared parking location.
          </p>

          <form onSubmit={handleUnlockSubmit} className="mt-5 space-y-3">
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Private access key"
              className="w-full rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            {authError && (
              <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={!tokenInput.trim()}
              className="w-full rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              Unlock TapPark
            </button>
          </form>
        </div>
      </main>
    );
  }

  const undergroundTags = [
    spot?.floor ? `Floor ${spot.floor}` : null,
    spot?.zone ? `Zone ${spot.zone}` : null,
    spot?.spotNumber ? `Spot ${spot.spotNumber}` : null,
  ].filter(Boolean);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-4 pb-10 pt-4">
      <header className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Car className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold leading-tight text-white">TapPark</h1>
            <p className="text-[11px] text-slate-400">
              {!isOnline
                ? 'Offline mode'
                : pendingOp
                  ? 'Pending sync'
                  : isSyncing
                    ? 'Syncing...'
                    : 'Shared car synced'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchLatestState(token)}
            className="rounded-xl border border-slate-800 bg-slate-900 p-2.5 text-slate-300 transition hover:border-slate-700 hover:text-white"
            aria-label="Refresh parking location"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setShowSetupModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-emerald-300 transition hover:border-emerald-500/40"
          >
            <Nfc className="h-4 w-4" />
            NFC
          </button>
          <button
            type="button"
            onClick={() => {
              clearStoredToken();
              setToken(null);
            }}
            className="rounded-xl border border-slate-800 bg-slate-900 p-2.5 text-slate-400 transition hover:text-white"
            aria-label="Lock app"
            title="Lock app"
          >
            <Lock className="h-4 w-4" />
          </button>
        </div>
      </header>

      {(!isOnline || pendingOp) && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <span className="inline-flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            {isOnline
              ? 'Offline changes queued — ready to sync.'
              : 'No cell signal — changes saved safely on this phone.'}
          </span>
          {isOnline && pendingOp && (
            <button
              type="button"
              onClick={() => void flushPendingOperation(token)}
              className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 font-bold text-slate-950"
            >
              Sync
            </button>
          )}
        </div>
      )}

      {isLocatingPark && (
        <div className="mb-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-emerald-200">
                Acquiring GPS location...
              </p>
              <p className="mt-0.5 text-xs text-emerald-300/80">
                In an underground garage? Skip waiting and save notes immediately.
              </p>
            </div>
            <Compass className="h-5 w-5 shrink-0 animate-spin text-emerald-400" />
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
            className="mt-3 w-full rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
          >
            Skip GPS & Save Underground Spot Now
          </button>
        </div>
      )}

      {toast && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs text-slate-200 shadow-lg">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            {toast.message}
          </span>
          <div className="flex items-center gap-2">
            {toast.canUndo && state.previous && (
              <button
                type="button"
                onClick={() => void handleUndo()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 font-bold text-amber-300 hover:bg-amber-500/30"
              >
                <RotateCcw className="h-3 w-3" />
                Undo
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-white"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {!spot ? (
        <section className="mt-4 flex flex-1 flex-col items-center justify-center rounded-3xl border border-slate-800 bg-slate-900/70 p-7 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-slate-800 text-emerald-400">
            <Nfc className="h-8 w-8" />
          </div>
          <h2 className="text-xl font-bold text-white">No Car Location Saved</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Tap your NFC sticker inside the car when you park, or save your current
            location manually below.
          </p>

          <button
            type="button"
            disabled={isLocatingPark}
            onClick={() => startParkFlow(token)}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-5 py-3.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
          >
            <MapPin className="h-4 w-4" />
            Park Here Now
          </button>

          {state.previous && (
            <button
              type="button"
              onClick={() => void handleUndo()}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore cleared parking spot
            </button>
          )}
        </section>
      ) : (
        <div className="space-y-4">
          <section className="rounded-3xl border border-slate-800 bg-slate-900/85 p-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                    <MapPin className="h-3 w-3" />
                    Parked {formatRelativeTime(spot.parkedAt, nowMs)}
                  </span>
                  {spot.locationSource === 'underground_no_gps' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300">
                      <AlertTriangle className="h-3 w-3" />
                      Underground (No GPS)
                    </span>
                  ) : spot.locationSource === 'manual_pin' ? (
                    <span className="rounded-full bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300">
                      Manual map pin
                    </span>
                  ) : (
                    spot.accuracyMeters !== null && (
                      <span className="rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300">
                        GPS ±{spot.accuracyMeters} m
                      </span>
                    )
                  )}
                </div>

                {undergroundTags.length > 0 ? (
                  <p className="mt-2.5 text-xl font-bold tracking-tight text-white">
                    {undergroundTags.join(' • ')}
                  </p>
                ) : (
                  <p className="mt-2.5 text-lg font-bold text-white">
                    {activePin ? 'Car Pin Saved' : 'Underground Spot Saved'}
                  </p>
                )}

                {distanceMeters !== null && (
                  <p className="mt-1 text-xs font-medium text-sky-300">
                    {formatDistance(distanceMeters)} away • ~
                    {estimateWalkMinutes(distanceMeters)} min walk
                  </p>
                )}
              </div>

              {state.previous && (
                <button
                  type="button"
                  onClick={() => void handleUndo()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:border-amber-500/40"
                  title="Restore previous parking spot"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Undo
                </button>
              )}
            </div>

            {meterStatus && (
              <div
                className={`mt-3 flex items-center justify-between rounded-2xl border px-3 py-2 text-xs ${
                  meterStatus.tone === 'expired'
                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                    : meterStatus.tone === 'urgent'
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Clock className="h-3.5 w-3.5" />
                  Meter: {meterStatus.label}
                </span>
                <button
                  type="button"
                  onClick={() => handleDownloadCurrentIcs(spot)}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-950/50 px-2 py-1 text-[11px] font-semibold hover:bg-slate-950"
                >
                  <CalendarPlus className="h-3 w-3" />
                  Alert
                </button>
              </div>
            )}

            <div className="mt-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm leading-relaxed text-slate-200">
                  {spot.notes ? (
                    spot.notes
                  ) : (
                    <span className="italic text-slate-500">
                      No notes yet — add level, pillar, or nearby elevator.
                    </span>
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => setShowNotesSheet(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-slate-700"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </button>
              </div>
            </div>
          </section>

          {(activePin || isEditingPin) && (
            <section className="space-y-2.5">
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
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-sky-300 hover:border-slate-700"
                    >
                      <Compass className="h-3.5 w-3.5" />
                      {isLocatingUser ? 'Locating...' : 'My Distance'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPin(activePin);
                        setIsEditingPin(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300 hover:border-slate-700"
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
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!draftPin}
                      onClick={() => void handleSaveDraggedPin()}
                      className="flex-1 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50"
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
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 px-4 py-3 text-xs font-semibold text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
            >
              <MapPin className="h-4 w-4" />
              Drop Garage Entrance Pin on Map (Optional)
            </button>
          )}

          {activePin && (
            <div className="grid grid-cols-2 gap-3">
              <a
                href={buildAppleMapsUrl(activePin.lat, activePin.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-slate-200"
              >
                <Navigation className="h-4 w-4" />
                Apple Maps
              </a>
              <a
                href={buildGoogleMapsUrl(activePin.lat, activePin.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm font-bold text-white transition hover:bg-slate-700"
              >
                <Navigation className="h-4 w-4 text-emerald-400" />
                Google Maps
              </a>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={isLocatingPark}
              onClick={() => startParkFlow(token)}
              className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              <MapPin className="h-4 w-4" />
              Park Here Now
            </button>
            <button
              type="button"
              onClick={() => void handleClearSpot()}
              className="flex items-center justify-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm font-semibold text-slate-300 transition hover:border-rose-500/40 hover:text-rose-300"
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

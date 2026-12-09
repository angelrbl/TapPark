'use client';

import { CalendarPlus, Clock, MapPin, X } from 'lucide-react';
import { useState } from 'react';
import { buildMeterReminderIcs } from '@/lib/ics';
import type { ParkingSpot, UpdateParkingInput } from '@/lib/types';

const FLOOR_PRESETS = ['G', 'P1', 'P2', 'P3', 'B1', 'B2', 'B3', 'Roof'];
const METER_PRESETS = [
  { label: 'Off', minutes: 0 },
  { label: '30m', minutes: 30 },
  { label: '1h', minutes: 60 },
  { label: '2h', minutes: 120 },
  { label: '3h', minutes: 180 },
  { label: '4h', minutes: 240 },
];

interface NotesSheetProps {
  spot: ParkingSpot;
  isSaving: boolean;
  onSave: (patch: UpdateParkingInput) => Promise<void>;
  onClose: () => void;
}

function toTimeInputValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function computeFutureIsoFromTime(hhmm: string): string | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const now = new Date();
  const target = new Date(now);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.toISOString();
}

function computePresetExpiryIso(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

export default function NotesSheet({
  spot,
  isSaving,
  onSave,
  onClose,
}: NotesSheetProps) {
  const [floor, setFloor] = useState(spot.floor ?? '');
  const [zone, setZone] = useState(spot.zone ?? '');
  const [spotNumber, setSpotNumber] = useState(spot.spotNumber ?? '');
  const [notes, setNotes] = useState(spot.notes ?? '');
  const [meterExpiresAt, setMeterExpiresAt] = useState<string | null>(
    spot.meterExpiresAt,
  );
  const [customTime, setCustomTime] = useState(toTimeInputValue(spot.meterExpiresAt));
  const [error, setError] = useState<string | null>(null);

  function handleMeterPreset(minutes: number) {
    if (minutes === 0) {
      setMeterExpiresAt(null);
      setCustomTime('');
      return;
    }
    const expires = computePresetExpiryIso(minutes);
    setMeterExpiresAt(expires);
    setCustomTime(toTimeInputValue(expires));
  }

  function handleCustomTimeChange(value: string) {
    setCustomTime(value);
    if (!value) {
      setMeterExpiresAt(null);
      return;
    }
    const iso = computeFutureIsoFromTime(value);
    setMeterExpiresAt(iso);
  }

  function handleDownloadIcs() {
    if (!meterExpiresAt) return;
    const content = buildMeterReminderIcs({
      expiresAt: meterExpiresAt,
      floor: floor.trim() || null,
      zone: zone.trim() || null,
      spotNumber: spotNumber.trim() || null,
      notes: notes.trim(),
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

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await onSave({
        floor: floor.trim() || null,
        zone: zone.trim() || null,
        spotNumber: spotNumber.trim() || null,
        notes: notes.trim(),
        meterExpiresAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save notes.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit parking notes"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-800 bg-slate-900 p-5 pb-8 shadow-2xl sm:rounded-3xl sm:pb-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">Parking Details</h2>
              <p className="text-xs text-slate-400">
                Save floor, zone, spot number, or meter limit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Close parking details"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Floor / Level
              </label>
              {floor && (
                <button
                  type="button"
                  onClick={() => setFloor('')}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="mb-2 grid grid-cols-4 gap-2">
              {FLOOR_PRESETS.map((preset) => {
                const selected = floor.toUpperCase() === preset.toUpperCase();
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFloor(selected ? '' : preset)}
                    className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                      selected
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              maxLength={24}
              placeholder="Or custom level (e.g. -2, Mezzanine)"
              className="w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="tappark-zone"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400"
              >
                Zone / Color
              </label>
              <input
                id="tappark-zone"
                type="text"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                maxLength={40}
                placeholder="Orange, Row C..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tappark-spot"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400"
              >
                Spot #
              </label>
              <input
                id="tappark-spot"
                type="text"
                value={spotNumber}
                onChange={(e) => setSpotNumber(e.target.value)}
                maxLength={24}
                placeholder="42, A-14..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="tappark-notes"
                className="text-xs font-medium uppercase tracking-wider text-slate-400"
              >
                Notes
              </label>
              <span className="text-[11px] text-slate-500">{notes.length}/500</span>
            </div>
            <textarea
              id="tappark-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Near North elevator, blue pillar, pay station on left..."
              className="w-full resize-none rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-300">
                <Clock className="h-4 w-4 text-amber-400" />
                Parking Meter Timer
              </div>
              {meterExpiresAt && (
                <span className="text-xs font-medium text-amber-300">
                  Ends{' '}
                  {new Date(meterExpiresAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>

            <div className="mb-2.5 grid grid-cols-3 gap-2 sm:grid-cols-6">
              {METER_PRESETS.map((preset) => {
                const isOffActive = preset.minutes === 0 && !meterExpiresAt;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleMeterPreset(preset.minutes)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                      isOffActive
                        ? 'border-slate-600 bg-slate-800 text-white'
                        : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-amber-500/50 hover:text-amber-300'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="time"
                value={customTime}
                onChange={(e) => handleCustomTimeChange(e.target.value)}
                aria-label="Custom meter expiration time"
                className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none"
              />
              {meterExpiresAt && (
                <button
                  type="button"
                  onClick={handleDownloadIcs}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                >
                  <CalendarPlus className="h-4 w-4" />
                  Calendar Alert
                </button>
              )}
            </div>
          </div>

          {error && (
            <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-2xl border border-slate-700 bg-slate-800/70 px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              Done
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-[2] rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save Parking Notes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

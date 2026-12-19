'use client';

import { CalendarPlus, X } from 'lucide-react';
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
      className="fixed inset-0 z-[2000] flex items-end justify-center bg-[#111315]/45 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit parking notes"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[#DFDDD6] bg-white p-5 pb-8 shadow-xl sm:rounded-2xl sm:pb-6">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#D8D5CD] sm:hidden" />

        <div className="mb-5 flex items-start justify-between border-b border-[#ECEAE3] pb-3.5">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#111315]">
              Parking Details
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7078]">
              Floor, bay number, notes, or meter timer
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6B7078] transition hover:bg-[#F4F3EF] hover:text-[#111315]"
            aria-label="Close parking details"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7078]">
                Floor / Level
              </label>
              {floor && (
                <button
                  type="button"
                  onClick={() => setFloor('')}
                  className="text-xs font-medium text-[#6B7078] hover:text-[#111315]"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="mb-2 grid grid-cols-4 gap-1.5">
              {FLOOR_PRESETS.map((preset) => {
                const selected = floor.toUpperCase() === preset.toUpperCase();
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFloor(selected ? '' : preset)}
                    className={`rounded-lg border px-3 py-2 text-sm font-semibold tabular-nums transition ${
                      selected
                        ? 'border-[#111315] bg-[#111315] text-white'
                        : 'border-[#DFDDD6] bg-[#F8F7F4] text-[#2A2D32] hover:border-[#B9B5AC]'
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
              placeholder="Custom level (e.g. -2, Mezzanine)"
              className="w-full rounded-xl border border-[#DFDDD6] bg-[#F8F7F4] px-3.5 py-2.5 text-sm text-[#111315] placeholder:text-[#8E929A] focus:border-[#0B5FFF] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="tappark-zone"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[#6B7078]"
              >
                Zone / Color
              </label>
              <input
                id="tappark-zone"
                type="text"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                maxLength={40}
                placeholder="Orange, Row C"
                className="w-full rounded-xl border border-[#DFDDD6] bg-[#F8F7F4] px-3.5 py-2.5 text-sm text-[#111315] placeholder:text-[#8E929A] focus:border-[#0B5FFF] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tappark-spot"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[#6B7078]"
              >
                Spot #
              </label>
              <input
                id="tappark-spot"
                type="text"
                value={spotNumber}
                onChange={(e) => setSpotNumber(e.target.value)}
                maxLength={24}
                placeholder="42, A-14"
                className="w-full rounded-xl border border-[#DFDDD6] bg-[#F8F7F4] px-3.5 py-2.5 text-sm text-[#111315] placeholder:text-[#8E929A] focus:border-[#0B5FFF] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="tappark-notes"
                className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7078]"
              >
                Notes
              </label>
              <span className="text-[11px] tabular-nums text-[#8E929A]">
                {notes.length}/500
              </span>
            </div>
            <textarea
              id="tappark-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Near North elevator, blue pillar, exit ramp on left..."
              className="w-full resize-none rounded-xl border border-[#DFDDD6] bg-[#F8F7F4] px-3.5 py-2.5 text-sm text-[#111315] placeholder:text-[#8E929A] focus:border-[#0B5FFF] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-[#E5E3DC] bg-[#F8F7F4] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4A4E55]">
                Meter Timer
              </span>
              {meterExpiresAt && (
                <span className="text-xs font-semibold tabular-nums text-[#B45309]">
                  Ends{' '}
                  {new Date(meterExpiresAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>

            <div className="mb-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {METER_PRESETS.map((preset) => {
                const isOffActive = preset.minutes === 0 && !meterExpiresAt;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleMeterPreset(preset.minutes)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-semibold tabular-nums transition ${
                      isOffActive
                        ? 'border-[#111315] bg-[#111315] text-white'
                        : 'border-[#DFDDD6] bg-white text-[#2A2D32] hover:border-[#B9B5AC]'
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
                className="flex-1 rounded-lg border border-[#DFDDD6] bg-white px-3 py-2 text-sm tabular-nums text-[#111315] focus:border-[#0B5FFF] focus:outline-none"
              />
              {meterExpiresAt && (
                <button
                  type="button"
                  onClick={handleDownloadIcs}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-[#FEF3C7] px-3 py-2 text-xs font-semibold text-[#92400E] transition hover:bg-[#FDE68A]"
                >
                  <CalendarPlus className="h-4 w-4" />
                  Calendar Alert
                </button>
              )}
            </div>
          </div>

          {error && (
            <p className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              {error}
            </p>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-[#DFDDD6] bg-white px-4 py-3 text-sm font-semibold text-[#2A2D32] transition hover:bg-[#F8F7F4]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-[2] rounded-xl bg-[#0B5FFF] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#094ED8] disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save Details'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

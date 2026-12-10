import { describe, expect, it } from 'vitest';
import { verifySecretToken } from '../auth';
import {
  buildAppleMapsUrl,
  buildGoogleMapsUrl,
  estimateWalkMinutes,
  formatDistance,
  formatRelativeTime,
  haversineDistanceMeters,
} from '../geo';
import { buildMeterReminderIcs } from '../ics';
import {
  hasSpotChanges,
  isPendingOpRedundant,
  loadPendingOp,
  PENDING_OP_KEY,
  queuePendingOp,
} from '../offlineQueue';
import type { ParkingSpot } from '../types';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
}

describe('verifySecretToken', () => {
  it('validates matching secrets and fails closed when blank', () => {
    expect(verifySecretToken('abc-123', 'abc-123')).toBe(true);
    expect(verifySecretToken('abc-124', 'abc-123')).toBe(false);
    expect(verifySecretToken('abc-123', '')).toBe(false);
    expect(verifySecretToken('', 'abc-123')).toBe(false);
  });
});

describe('geo helpers', () => {
  it('calculates haversine distance and formats walking time', () => {
    const meters = haversineDistanceMeters(
      { lat: 40.4168, lng: -3.7038 },
      { lat: 40.4186, lng: -3.7038 },
    );
    expect(meters).toBeGreaterThan(180);
    expect(meters).toBeLessThan(220);
    expect(formatDistance(meters)).toMatch(/m$/);
    expect(estimateWalkMinutes(meters)).toBeGreaterThanOrEqual(2);
  });

  it('builds Apple and Google walking direction URLs', () => {
    expect(buildAppleMapsUrl(40.4, -3.7)).toBe(
      'https://maps.apple.com/?daddr=40.4,-3.7&dirflg=w',
    );
    expect(buildGoogleMapsUrl(40.4, -3.7)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=40.4,-3.7&travelmode=walking',
    );
  });

  it('formats relative elapsed timestamps', () => {
    const base = Date.parse('2026-12-09T12:00:00.000Z');
    expect(formatRelativeTime('2026-12-09T11:59:40.000Z', base)).toBe('Just now');
    expect(formatRelativeTime('2026-12-09T11:45:00.000Z', base)).toBe('15m ago');
    expect(formatRelativeTime('2026-12-09T09:30:00.000Z', base)).toBe('2h 30m ago');
  });
});

describe('buildMeterReminderIcs', () => {
  it('creates a valid VCALENDAR payload with underground details', () => {
    const ics = buildMeterReminderIcs({
      expiresAt: '2026-12-09T14:00:00.000Z',
      floor: 'B2',
      zone: 'Orange',
      spotNumber: '42',
      notes: 'Near north lift, gate A',
    });

    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART:20261209T135000Z');
    expect(ics).toContain('DTEND:20261209T140000Z');
    expect(ics).toContain('Floor B2\\, Zone Orange\\, Spot 42');
    expect(ics).toContain('BEGIN:VALARM');
  });
});

describe('offlineQueue', () => {
  it('coalesces offline notes updates into a pending create operation', () => {
    const storage = new MemoryStorage();

    queuePendingOp(
      {
        kind: 'create',
        queuedAt: '2026-12-09T10:00:00.000Z',
        payload: {
          lat: null,
          lng: null,
          accuracyMeters: null,
          locationSource: 'underground_no_gps',
          floor: null,
          zone: null,
          spotNumber: null,
          notes: '',
          meterExpiresAt: null,
        },
      },
      storage,
    );

    const coalesced = queuePendingOp(
      {
        kind: 'update',
        queuedAt: '2026-12-09T10:01:00.000Z',
        payload: {
          floor: 'B2',
          spotNumber: '42',
          notes: 'Yellow pillar',
        },
      },
      storage,
    );

    expect(coalesced.kind).toBe('create');
    if (coalesced.kind === 'create') {
      expect(coalesced.payload.floor).toBe('B2');
      expect(coalesced.payload.spotNumber).toBe('42');
      expect(coalesced.payload.notes).toBe('Yellow pillar');
      expect(coalesced.payload.clientUpdatedAt).toBe('2026-12-09T10:01:00.000Z');
    }
  });

  it('detects redundant queued updates, clears, and stale creates', () => {
    const activeSpot: ParkingSpot = {
      id: 'spot-1',
      lat: 40.4,
      lng: -3.7,
      accuracyMeters: 10,
      locationSource: 'gps',
      floor: 'B2',
      zone: 'Orange',
      spotNumber: '42',
      notes: 'Near elevator',
      meterExpiresAt: null,
      parkedAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:05:00.000Z',
    };

    expect(
      hasSpotChanges(activeSpot, {
        floor: 'B2',
        zone: 'Orange',
        spotNumber: '42',
        notes: 'Near elevator',
        meterExpiresAt: null,
      }),
    ).toBe(false);

    expect(
      hasSpotChanges(activeSpot, {
        floor: 'B3',
      }),
    ).toBe(true);

    // Update queued before a newer parking session is redundant
    expect(
      isPendingOpRedundant(
        {
          kind: 'update',
          queuedAt: '2026-12-10T09:00:00.000Z',
          payload: { notes: 'Old garage note' },
        },
        { current: activeSpot, previous: null },
      ),
    ).toBe(true);

    // Update that already matches server is redundant
    expect(
      isPendingOpRedundant(
        {
          kind: 'update',
          queuedAt: '2026-12-10T10:06:00.000Z',
          payload: { floor: 'B2', notes: 'Near elevator' },
        },
        { current: activeSpot, previous: null },
      ),
    ).toBe(true);

    // Clear when server is already empty is redundant
    expect(
      isPendingOpRedundant(
        { kind: 'clear', queuedAt: '2026-12-10T10:06:00.000Z' },
        { current: null, previous: activeSpot },
      ),
    ).toBe(true);

    // Create already reflected or superseded on server is redundant
    expect(
      isPendingOpRedundant(
        {
          kind: 'create',
          queuedAt: '2026-12-10T10:04:00.000Z',
          payload: {
            lat: 40.4,
            lng: -3.7,
            accuracyMeters: 10,
            locationSource: 'gps',
            floor: null,
            zone: null,
            spotNumber: null,
            notes: '',
            meterExpiresAt: null,
            clientUpdatedAt: '2026-12-10T10:04:00.000Z',
          },
        },
        { current: activeSpot, previous: null },
      ),
    ).toBe(true);
  });

  it('ignores malformed pending operation payloads', () => {
    const storage = new MemoryStorage();
    storage.setItem(PENDING_OP_KEY, '{"kind":"unknown"}');
    expect(loadPendingOp(storage)).toBeNull();
  });
});

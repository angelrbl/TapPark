import { describe, expect, it } from 'vitest';
import { createParkingRepository, MemoryParkingBackend } from '../storage';

describe('parking repository', () => {
  it('overwrites previous active spot and retains single-slot undo buffer', async () => {
    const repo = createParkingRepository(new MemoryParkingBackend());

    const first = await repo.saveNewSpot({
      lat: 40.4168,
      lng: -3.7038,
      accuracyMeters: 12,
      locationSource: 'gps',
      floor: null,
      zone: null,
      spotNumber: null,
      notes: 'Street corner',
      meterExpiresAt: null,
    });
    expect(first.staleIgnored).toBe(false);
    expect(first.state.current?.notes).toBe('Street corner');
    expect(first.state.previous).toBeNull();

    const second = await repo.saveNewSpot({
      lat: null,
      lng: null,
      accuracyMeters: null,
      locationSource: 'underground_no_gps',
      floor: 'B2',
      zone: 'Orange',
      spotNumber: '42',
      notes: 'Mall underground',
      meterExpiresAt: null,
    });
    expect(second.state.current?.floor).toBe('B2');
    expect(second.state.previous?.notes).toBe('Street corner');
  });

  it('preserves previous spot when editing notes and supports 1-tap undo', async () => {
    const repo = createParkingRepository(new MemoryParkingBackend());

    await repo.saveNewSpot({
      lat: 10,
      lng: 20,
      accuracyMeters: 5,
      locationSource: 'gps',
      floor: null,
      zone: null,
      spotNumber: null,
      notes: 'First spot',
      meterExpiresAt: null,
    });

    await repo.saveNewSpot({
      lat: 30,
      lng: 40,
      accuracyMeters: 8,
      locationSource: 'gps',
      floor: null,
      zone: null,
      spotNumber: null,
      notes: 'Accidental tap',
      meterExpiresAt: null,
    });

    const updated = await repo.updateCurrentSpot({ floor: 'B1', notes: 'Edited' });
    expect(updated?.current?.floor).toBe('B1');
    expect(updated?.previous?.notes).toBe('First spot');

    const undone = await repo.undoLastChange();
    expect(undone.restored).toBe(true);
    expect(undone.state.current?.notes).toBe('First spot');
    expect(undone.state.previous).toBeNull();
  });

  it('ignores stale offline sync payloads older than current spot', async () => {
    const repo = createParkingRepository(new MemoryParkingBackend());

    await repo.saveNewSpot({
      lat: 50,
      lng: 10,
      accuracyMeters: 10,
      locationSource: 'gps',
      floor: null,
      zone: null,
      spotNumber: null,
      notes: 'Newer scan by sister',
      meterExpiresAt: null,
      clientUpdatedAt: '2026-12-09T12:00:00.000Z',
    });

    const stale = await repo.saveNewSpot({
      lat: 1,
      lng: 1,
      accuracyMeters: 10,
      locationSource: 'gps',
      floor: null,
      zone: null,
      spotNumber: null,
      notes: 'Old offline queue',
      meterExpiresAt: null,
      clientUpdatedAt: '2026-12-09T10:00:00.000Z',
    });

    expect(stale.staleIgnored).toBe(true);
    expect(stale.state.current?.notes).toBe('Newer scan by sister');
  });

  it('clears current spot into previous undo slot', async () => {
    const repo = createParkingRepository(new MemoryParkingBackend());

    await repo.saveNewSpot({
      lat: 12,
      lng: 34,
      accuracyMeters: 6,
      locationSource: 'gps',
      floor: 'P1',
      zone: null,
      spotNumber: null,
      notes: 'Saved spot',
      meterExpiresAt: null,
    });

    const cleared = await repo.clearCurrentSpot();
    expect(cleared.current).toBeNull();
    expect(cleared.previous?.floor).toBe('P1');
  });
});

import { describe, expect, it } from 'vitest';
import {
  validateCoordinates,
  validateCreateParkingPayload,
  validateUpdateParkingPayload,
} from '../validation';

describe('validateCoordinates', () => {
  it('accepts valid latitude and longitude pairs', () => {
    expect(validateCoordinates(40.4168, -3.7038)).toEqual({
      ok: true,
      data: { lat: 40.4168, lng: -3.7038 },
    });
  });

  it('accepts null coordinates for underground parking', () => {
    expect(validateCoordinates(null, null)).toEqual({
      ok: true,
      data: { lat: null, lng: null },
    });
  });

  it('rejects partial coordinates', () => {
    const res = validateCoordinates(40.4, null);
    expect(res.ok).toBe(false);
  });

  it('rejects out-of-range latitude or longitude', () => {
    expect(validateCoordinates(91, 0).ok).toBe(false);
    expect(validateCoordinates(0, -181).ok).toBe(false);
    expect(validateCoordinates(Number.NaN, 0).ok).toBe(false);
  });
});

describe('validateCreateParkingPayload', () => {
  it('normalizes underground spots with no GPS and trims fields', () => {
    const res = validateCreateParkingPayload({
      lat: null,
      lng: null,
      floor: '  B2 ',
      zone: ' Orange ',
      spotNumber: ' 42 ',
      notes: '  Near North lift  ',
    });

    expect(res).toEqual({
      ok: true,
      data: {
        lat: null,
        lng: null,
        accuracyMeters: null,
        locationSource: 'underground_no_gps',
        floor: 'B2',
        zone: 'Orange',
        spotNumber: '42',
        notes: 'Near North lift',
        meterExpiresAt: null,
        parkedAt: null,
        clientUpdatedAt: null,
      },
    });
  });

  it('rejects overly long notes', () => {
    const res = validateCreateParkingPayload({
      lat: null,
      lng: null,
      notes: 'x'.repeat(501),
    });
    expect(res.ok).toBe(false);
  });
});

describe('validateUpdateParkingPayload', () => {
  it('rejects empty patch payloads', () => {
    expect(validateUpdateParkingPayload({}).ok).toBe(false);
  });

  it('validates partial underground note updates', () => {
    const res = validateUpdateParkingPayload({
      floor: 'P1',
      notes: 'Facing exit ramp',
    });
    expect(res).toEqual({
      ok: true,
      data: {
        floor: 'P1',
        notes: 'Facing exit ramp',
      },
    });
  });
});

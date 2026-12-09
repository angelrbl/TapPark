import type {
  CreateParkingInput,
  LocationSource,
  UpdateParkingInput,
} from './types';

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

const ALLOWED_SOURCES = new Set<LocationSource>([
  'gps',
  'manual_pin',
  'underground_no_gps',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeOptionalText(
  value: unknown,
  maxLength: number,
  fieldLabel: string,
): ValidationResult<string | null> {
  if (value === undefined || value === null) {
    return { ok: true, data: null };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldLabel} must be a string.` };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: true, data: null };
  }
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      error: `${fieldLabel} cannot exceed ${maxLength} characters.`,
    };
  }
  return { ok: true, data: trimmed };
}

function sanitizeNotes(value: unknown): ValidationResult<string> {
  if (value === undefined || value === null) {
    return { ok: true, data: '' };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: 'Notes must be a string.' };
  }
  const trimmed = value.trim();
  if (trimmed.length > 500) {
    return { ok: false, error: 'Notes cannot exceed 500 characters.' };
  }
  return { ok: true, data: trimmed };
}

export function validateCoordinates(
  lat: unknown,
  lng: unknown,
): ValidationResult<{ lat: number | null; lng: number | null }> {
  const latEmpty = lat === undefined || lat === null;
  const lngEmpty = lng === undefined || lng === null;

  if (latEmpty && lngEmpty) {
    return { ok: true, data: { lat: null, lng: null } };
  }
  if (latEmpty !== lngEmpty) {
    return {
      ok: false,
      error: 'Latitude and longitude must either both be provided or both be null.',
    };
  }
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return { ok: false, error: 'Latitude and longitude must be numbers.' };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'Latitude and longitude must be finite numbers.' };
  }
  if (lat < -90 || lat > 90) {
    return { ok: false, error: 'Latitude must be between -90 and 90.' };
  }
  if (lng < -180 || lng > 180) {
    return { ok: false, error: 'Longitude must be between -180 and 180.' };
  }

  return { ok: true, data: { lat, lng } };
}

function validateAccuracy(value: unknown): ValidationResult<number | null> {
  if (value === undefined || value === null) {
    return { ok: true, data: null };
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 50_000) {
    return { ok: false, error: 'Accuracy must be a valid non-negative meter value.' };
  }
  return { ok: true, data: Math.round(value) };
}

function validateOptionalIso(
  value: unknown,
  fieldLabel: string,
): ValidationResult<string | null> {
  if (value === undefined || value === null || value === '') {
    return { ok: true, data: null };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldLabel} must be an ISO timestamp string.` };
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return { ok: false, error: `${fieldLabel} is not a valid timestamp.` };
  }
  return { ok: true, data: new Date(parsed).toISOString() };
}

function validateLocationSource(
  value: unknown,
  hasCoords: boolean,
): ValidationResult<LocationSource> {
  if (value === undefined || value === null) {
    return { ok: true, data: hasCoords ? 'gps' : 'underground_no_gps' };
  }
  if (typeof value !== 'string' || !ALLOWED_SOURCES.has(value as LocationSource)) {
    return { ok: false, error: 'Invalid locationSource value.' };
  }
  return { ok: true, data: value as LocationSource };
}

/**
 * Validates and normalizes a POST /api/parking payload.
 */
export function validateCreateParkingPayload(
  body: unknown,
): ValidationResult<CreateParkingInput> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const coords = validateCoordinates(body.lat, body.lng);
  if (!coords.ok) return coords;

  const accuracy = validateAccuracy(body.accuracyMeters);
  if (!accuracy.ok) return accuracy;

  const hasCoords = coords.data.lat !== null && coords.data.lng !== null;
  const source = validateLocationSource(body.locationSource, hasCoords);
  if (!source.ok) return source;

  const floor = sanitizeOptionalText(body.floor, 24, 'Floor');
  if (!floor.ok) return floor;

  const zone = sanitizeOptionalText(body.zone, 40, 'Zone');
  if (!zone.ok) return zone;

  const spotNumber = sanitizeOptionalText(body.spotNumber, 24, 'Spot number');
  if (!spotNumber.ok) return spotNumber;

  const notes = sanitizeNotes(body.notes);
  if (!notes.ok) return notes;

  const meterExpiresAt = validateOptionalIso(body.meterExpiresAt, 'meterExpiresAt');
  if (!meterExpiresAt.ok) return meterExpiresAt;

  const parkedAt = validateOptionalIso(body.parkedAt, 'parkedAt');
  if (!parkedAt.ok) return parkedAt;

  const clientUpdatedAt = validateOptionalIso(body.clientUpdatedAt, 'clientUpdatedAt');
  if (!clientUpdatedAt.ok) return clientUpdatedAt;

  return {
    ok: true,
    data: {
      lat: coords.data.lat,
      lng: coords.data.lng,
      accuracyMeters: hasCoords ? accuracy.data : null,
      locationSource: hasCoords ? source.data : 'underground_no_gps',
      floor: floor.data,
      zone: zone.data,
      spotNumber: spotNumber.data,
      notes: notes.data,
      meterExpiresAt: meterExpiresAt.data,
      parkedAt: parkedAt.data,
      clientUpdatedAt: clientUpdatedAt.data,
    },
  };
}

/**
 * Validates and normalizes a PATCH /api/parking payload.
 */
export function validateUpdateParkingPayload(
  body: unknown,
): ValidationResult<UpdateParkingInput> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const patch: UpdateParkingInput = {};

  if ('lat' in body || 'lng' in body) {
    const coords = validateCoordinates(body.lat, body.lng);
    if (!coords.ok) return coords;
    patch.lat = coords.data.lat;
    patch.lng = coords.data.lng;
  }

  if ('accuracyMeters' in body) {
    const accuracy = validateAccuracy(body.accuracyMeters);
    if (!accuracy.ok) return accuracy;
    patch.accuracyMeters = accuracy.data;
  }

  if ('locationSource' in body) {
    const hasCoords = patch.lat !== null && patch.lat !== undefined;
    const source = validateLocationSource(body.locationSource, hasCoords);
    if (!source.ok) return source;
    patch.locationSource = source.data;
  }

  if ('floor' in body) {
    const floor = sanitizeOptionalText(body.floor, 24, 'Floor');
    if (!floor.ok) return floor;
    patch.floor = floor.data;
  }

  if ('zone' in body) {
    const zone = sanitizeOptionalText(body.zone, 40, 'Zone');
    if (!zone.ok) return zone;
    patch.zone = zone.data;
  }

  if ('spotNumber' in body) {
    const spotNumber = sanitizeOptionalText(body.spotNumber, 24, 'Spot number');
    if (!spotNumber.ok) return spotNumber;
    patch.spotNumber = spotNumber.data;
  }

  if ('notes' in body) {
    const notes = sanitizeNotes(body.notes);
    if (!notes.ok) return notes;
    patch.notes = notes.data;
  }

  if ('meterExpiresAt' in body) {
    const meter = validateOptionalIso(body.meterExpiresAt, 'meterExpiresAt');
    if (!meter.ok) return meter;
    patch.meterExpiresAt = meter.data;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'At least one field must be provided to update.' };
  }

  return { ok: true, data: patch };
}

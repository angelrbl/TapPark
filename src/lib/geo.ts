import type { Coordinates } from './types';

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes straight-line surface distance in meters between two WGS84 points.
 */
export function haversineDistanceMeters(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

/**
 * Formats meters cleanly for display on mobile.
 */
export function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.max(1, Math.round(meters))} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Estimates walking minutes at ~4.8 km/h (80 m/min).
 */
export function estimateWalkMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 80));
}

/**
 * Formats an elapsed duration label such as "Just now", "14m ago", or "2h 10m ago".
 */
export function formatRelativeTime(isoTimestamp: string, nowMs = Date.now()): string {
  const thenMs = Date.parse(isoTimestamp);
  if (Number.isNaN(thenMs)) {
    return 'Unknown time';
  }
  const diffSeconds = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (diffSeconds < 45) return 'Just now';

  const totalMinutes = Math.floor(diffSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m ago`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0 ? `${hours}h ${minutes}m ago` : `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h ago` : `${days}d ago`;
}

export function buildAppleMapsUrl(lat: number, lng: number): string {
  return `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=w`;
}

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
}

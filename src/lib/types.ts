export type LocationSource = 'gps' | 'manual_pin' | 'underground_no_gps';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface ParkingSpot {
  id: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  locationSource: LocationSource;
  floor: string | null;
  zone: string | null;
  spotNumber: string | null;
  notes: string;
  meterExpiresAt: string | null;
  parkedAt: string;
  updatedAt: string;
}

export interface ParkingState {
  current: ParkingSpot | null;
  previous: ParkingSpot | null;
}

export interface CreateParkingInput {
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  locationSource: LocationSource;
  floor: string | null;
  zone: string | null;
  spotNumber: string | null;
  notes: string;
  meterExpiresAt: string | null;
  parkedAt?: string | null;
  clientUpdatedAt?: string | null;
}

export interface UpdateParkingInput {
  lat?: number | null;
  lng?: number | null;
  accuracyMeters?: number | null;
  locationSource?: LocationSource;
  floor?: string | null;
  zone?: string | null;
  spotNumber?: string | null;
  notes?: string;
  meterExpiresAt?: string | null;
}

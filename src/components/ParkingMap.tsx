'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Coordinates } from '@/lib/types';

interface ParkingMapProps {
  carCoords: Coordinates | null;
  accuracyMeters: number | null;
  userCoords: Coordinates | null;
  isEditingPin: boolean;
  onPinChange: (coords: Coordinates) => void;
}

function createCarIcon(draggable: boolean): L.DivIcon {
  return L.divIcon({
    className: 'tappark-car-marker',
    iconSize: [40, 48],
    iconAnchor: [20, 44],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;cursor:${draggable ? 'grab' : 'pointer'};">
        <div style="width:36px;height:36px;border-radius:9999px;background:#10b981;border:3px solid #ecfdf5;box-shadow:0 8px 20px rgba(16,185,129,0.45);display:flex;align-items:center;justify-content:center;color:#052e16;font-weight:800;font-size:15px;">P</div>
        <div style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-top:10px solid #ecfdf5;margin-top:-2px;"></div>
      </div>
    `,
  });
}

function createUserIcon(): L.DivIcon {
  return L.divIcon({
    className: 'tappark-user-marker',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    html: `
      <div style="width:18px;height:18px;border-radius:9999px;background:#38bdf8;border:3px solid #f0f9ff;box-shadow:0 0 0 6px rgba(56,189,248,0.28);"></div>
    `,
  });
}

export default function ParkingMap({
  carCoords,
  accuracyMeters,
  userCoords,
  isEditingPin,
  onPinChange,
}: ParkingMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const carMarkerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const onPinChangeRef = useRef(onPinChange);
  const isEditingRef = useRef(isEditingPin);

  useEffect(() => {
    onPinChangeRef.current = onPinChange;
    isEditingRef.current = isEditingPin;
  }, [onPinChange, isEditingPin]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = carCoords
      ? [carCoords.lat, carCoords.lng]
      : userCoords
        ? [userCoords.lat, userCoords.lng]
        : [40.4168, -3.7038];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: carCoords || userCoords ? 17 : 3,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      if (!isEditingRef.current) return;
      onPinChangeRef.current({
        lat: Number(event.latlng.lat.toFixed(6)),
        lng: Number(event.latlng.lng.toFixed(6)),
      });
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      carMarkerRef.current = null;
      accuracyCircleRef.current = null;
      userMarkerRef.current = null;
    };
    // Initialize map once; subsequent updates happen via marker/circle refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (carCoords) {
      const latLng: [number, number] = [carCoords.lat, carCoords.lng];
      if (!carMarkerRef.current) {
        const marker = L.marker(latLng, {
          icon: createCarIcon(isEditingPin),
          draggable: isEditingPin,
        }).addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          onPinChangeRef.current({
            lat: Number(pos.lat.toFixed(6)),
            lng: Number(pos.lng.toFixed(6)),
          });
        });
        carMarkerRef.current = marker;
      } else {
        carMarkerRef.current.setLatLng(latLng);
        carMarkerRef.current.setIcon(createCarIcon(isEditingPin));
        if (isEditingPin) {
          carMarkerRef.current.dragging?.enable();
        } else {
          carMarkerRef.current.dragging?.disable();
        }
      }

      if (accuracyMeters && accuracyMeters > 0) {
        if (!accuracyCircleRef.current) {
          accuracyCircleRef.current = L.circle(latLng, {
            radius: accuracyMeters,
            color: '#10b981',
            fillColor: '#10b981',
            fillOpacity: 0.12,
            weight: 1.5,
          }).addTo(map);
        } else {
          accuracyCircleRef.current.setLatLng(latLng);
          accuracyCircleRef.current.setRadius(accuracyMeters);
        }
      } else if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }

      if (!isEditingPin) {
        map.setView(latLng, Math.max(map.getZoom(), 17), { animate: true });
      }
    } else {
      carMarkerRef.current?.remove();
      carMarkerRef.current = null;
      accuracyCircleRef.current?.remove();
      accuracyCircleRef.current = null;
    }

    if (userCoords) {
      const userLatLng: [number, number] = [userCoords.lat, userCoords.lng];
      if (!userMarkerRef.current) {
        userMarkerRef.current = L.marker(userLatLng, {
          icon: createUserIcon(),
          interactive: false,
        }).addTo(map);
      } else {
        userMarkerRef.current.setLatLng(userLatLng);
      }
    } else {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
    }
  }, [carCoords, accuracyMeters, userCoords, isEditingPin]);

  return (
    <div className="relative h-64 w-full overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
      <div ref={containerRef} className="h-full w-full" />
      {isEditingPin && (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[400] rounded-xl bg-slate-950/90 px-3 py-2 text-center text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/40 backdrop-blur">
          {carCoords
            ? 'Drag the green P pin or tap anywhere on the map to adjust'
            : 'Tap anywhere on the map to drop your garage entrance pin'}
        </div>
      )}
    </div>
  );
}

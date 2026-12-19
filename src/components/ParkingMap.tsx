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
    iconSize: [38, 46],
    iconAnchor: [19, 43],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;cursor:${draggable ? 'grab' : 'pointer'};">
        <div style="width:34px;height:34px;border-radius:9999px;background:#0b5fff;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(17,19,21,0.28);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:800;font-size:14px;letter-spacing:-0.02em;">P</div>
        <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:9px solid #ffffff;margin-top:-2px;filter:drop-shadow(0 2px 2px rgba(17,19,21,0.22));"></div>
      </div>
    `,
  });
}

function createUserIcon(): L.DivIcon {
  return L.divIcon({
    className: 'tappark-user-marker',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `
      <div style="width:16px;height:16px;border-radius:9999px;background:#111315;border:3px solid #ffffff;box-shadow:0 0 0 4px rgba(11,95,255,0.25);"></div>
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
            color: '#0b5fff',
            fillColor: '#0b5fff',
            fillOpacity: 0.1,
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
    <div className="relative isolate z-0 h-64 w-full overflow-hidden rounded-2xl border border-[#D8D5CD] bg-[#EAE8E1]">
      <div ref={containerRef} className="h-full w-full" />
      {isEditingPin && (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[400] rounded-lg border border-[#D8D5CD] bg-white/95 px-3 py-2 text-center text-xs font-medium text-[#111315] shadow-sm">
          {carCoords
            ? 'Drag the P pin or tap the map to adjust location'
            : 'Tap anywhere on the map to pin the garage entrance'}
        </div>
      )}
    </div>
  );
}

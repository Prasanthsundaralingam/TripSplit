'use client';

import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import type { StopRecord } from '@/lib/data/types';
import { formatDurationMinutes, lookupKnownPlace, TRAVEL_MODE_META } from '@/lib/travel';

interface MappedStop {
  stop: StopRecord;
  index: number;
  lat: number;
  lng: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeNumberedIcon(num: number, isEndpoint: boolean) {
  const bg = isEndpoint ? '#4F46E5' : '#0D9488';
  return L.divIcon({
    className: 'tripsplit-map-pin',
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:${bg};color:#fff;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);">${num}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function syncLayers(
  map: L.Map,
  layerGroup: L.LayerGroup,
  mapped: MappedStop[],
  totalStops: number,
) {
  layerGroup.clearLayers();
  if (mapped.length === 0) return;

  // Per-leg polylines styled by travel mode
  for (let i = 1; i < mapped.length; i++) {
    const prev = mapped[i - 1];
    const curr = mapped[i];
    const mode = curr.stop.leg_mode ?? 'car';
    const meta = TRAVEL_MODE_META[mode];
    L.polyline(
      [
        [prev.lat, prev.lng],
        [curr.lat, curr.lng],
      ],
      {
        color: meta.color,
        weight: 4,
        opacity: 0.88,
        dashArray: meta.dashArray,
      },
    ).addTo(layerGroup);
  }

  // Numbered Stop Markers with escaped popup HTML
  for (const m of mapped) {
    const isEndpoint = m.index === 0 || m.index === totalStops - 1;
    const modeLine = m.stop.leg_mode
      ? `<div style="margin-top:2px;color:#475569;">Arrive via ${escapeHtml(
          TRAVEL_MODE_META[m.stop.leg_mode].label,
        )}${
          m.stop.leg_duration_minutes
            ? ` (~${escapeHtml(formatDurationMinutes(m.stop.leg_duration_minutes))})`
            : ''
        }</div>`
      : '';
    const notesLine = m.stop.notes
      ? `<div style="margin-top:4px;color:#64748b;">${escapeHtml(m.stop.notes)}</div>`
      : '';

    const popupHtml = `<div style="font-size:12px;line-height:1.35;"><div style="font-weight:700;">${
      m.index + 1
    }. ${escapeHtml(m.stop.name)}</div>${modeLine}${notesLine}</div>`;

    L.marker([m.lat, m.lng], {
      icon: makeNumberedIcon(m.index + 1, isEndpoint),
    })
      .bindPopup(popupHtml)
      .addTo(layerGroup);
  }

  const points: Array<[number, number]> = mapped.map((m) => [m.lat, m.lng]);
  if (points.length === 1) {
    map.setView(points[0], 10);
  } else {
    map.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 11 });
  }
}

export default function RouteMap({ stops }: { stops: StopRecord[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const mapped: MappedStop[] = useMemo(() => {
    const out: MappedStop[] = [];
    stops.forEach((s, idx) => {
      if (s.lat !== null && s.lng !== null) {
        out.push({ stop: s, index: idx, lat: s.lat, lng: s.lng });
      } else {
        const fallback = lookupKnownPlace(s.name);
        if (fallback) {
          out.push({ stop: s, index: idx, lat: fallback.lat, lng: fallback.lng });
        }
      }
    });
    return out;
  }, [stops]);

  const mappedRef = useRef({ mapped, totalStops: stops.length });
  useEffect(() => {
    mappedRef.current = { mapped, totalStops: stops.length };
  }, [mapped, stops.length]);

  const hasStops = mapped.length > 0;

  // Manage Leaflet instance imperatively so React 19 StrictMode & Next.js 16 <Activity>
  // route caching cleanly create and destroy the map without stale _panes or _leaflet_id errors.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasStops) return;

    const leafletEl = el as HTMLDivElement & { _leaflet_id?: number };
    if (leafletEl._leaflet_id !== undefined) {
      delete leafletEl._leaflet_id;
      leafletEl.innerHTML = '';
    }

    const initialFirst = mappedRef.current.mapped[0];
    const map = L.map(el, {
      center: initialFirst ? [initialFirst.lat, initialFirst.lng] : [26.9124, 75.7873],
      zoom: 6,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    syncLayers(map, group, mappedRef.current.mapped, mappedRef.current.totalStops);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize();
          })
        : null;
    ro?.observe(el);

    return () => {
      ro?.disconnect();
      mapRef.current = null;
      layerGroupRef.current = null;
      map.off();
      map.remove();
      if (leafletEl._leaflet_id !== undefined) {
        delete leafletEl._leaflet_id;
      }
    };
  }, [hasStops]);

  // Update markers & polylines smoothly whenever stops or travel modes change
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    syncLayers(map, group, mapped, stops.length);
  }, [mapped, stops.length]);

  if (!hasStops) {
    return (
      <div className="flex h-72 items-center justify-center rounded-2xl border border-dashed border-border bg-surface-muted/50 p-6 text-center text-xs text-muted-foreground">
        Pick recognized cities when adding or editing stops to visualize your route on OpenStreetMap.
      </div>
    );
  }

  return (
    <div className="h-80 w-full overflow-hidden rounded-2xl border border-border shadow-xs sm:h-96">
      <div ref={containerRef} className="h-full w-full z-0" />
    </div>
  );
}

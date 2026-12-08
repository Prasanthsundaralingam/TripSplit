import type { NextRequest } from 'next/server';
import { KNOWN_PLACES } from '@/lib/travel';

interface GeocodeResult {
  name: string;
  label: string;
  lat: number;
  lng: number;
  source: 'gazetteer' | 'nominatim';
}

const cache = new Map<string, { expiresAt: number; results: GeocodeResult[] }>();
let lastExternalCallMs = 0;

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get('q') ?? '').trim();
  if (q.length < 2 || q.length > 100) {
    return Response.json({ results: [] });
  }

  const key = q.toLowerCase();

  // 1. Always check offline curated gazetteer first for instant response
  const localMatches: GeocodeResult[] = KNOWN_PLACES.filter(
    (p) =>
      p.name.toLowerCase().includes(key) ||
      p.label.toLowerCase().includes(key),
  )
    .slice(0, 5)
    .map((p) => ({ ...p, source: 'gazetteer' as const }));

  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return Response.json({ results: cached.results });
  }

  // Exact offline hit avoids hammering Nominatim
  if (localMatches.some((m) => m.name.toLowerCase() === key)) {
    cache.set(key, { expiresAt: Date.now() + 86_400_000, results: localMatches });
    return Response.json({ results: localMatches });
  }

  // Respect OSM Nominatim 1 req/sec guideline; fall back gracefully if throttled or offline
  const now = Date.now();
  if (now - lastExternalCallMs < 1050) {
    return Response.json({ results: localMatches });
  }
  lastExternalCallMs = now;

  try {
    const contact = process.env.NOMINATIM_CONTACT_EMAIL?.trim() || 'hackathon-demo@tripsplit.app';
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '5');
    url.searchParams.set('addressdetails', '0');

    const res = await fetch(url.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': `TripSplit/1.0 (${contact})`,
      },
      signal: AbortSignal.timeout(3500),
    });

    if (!res.ok) {
      return Response.json({ results: localMatches });
    }

    const raw = (await res.json()) as Array<{
      display_name?: string;
      name?: string;
      lat?: string;
      lon?: string;
    }>;

    const remote: GeocodeResult[] = [];
    for (const item of raw) {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const label = item.display_name ?? q;
      const name = (item.name || label.split(',')[0] || q).trim().slice(0, 80);
      remote.push({ name, label: label.slice(0, 200), lat, lng, source: 'nominatim' });
    }

    const merged = [...localMatches];
    for (const r of remote) {
      if (!merged.some((m) => Math.abs(m.lat - r.lat) < 0.05 && Math.abs(m.lng - r.lng) < 0.05)) {
        merged.push(r);
      }
    }
    const finalResults = merged.slice(0, 6);
    cache.set(key, { expiresAt: Date.now() + 86_400_000, results: finalResults });
    return Response.json({ results: finalResults });
  } catch {
    return Response.json({ results: localMatches });
  }
}

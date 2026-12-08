import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { KNOWN_PLACES } from '@/lib/travel';

export interface GeocodeResult {
  name: string;
  label: string;
  lat: number;
  lng: number;
  source: 'gazetteer' | 'nominatim';
}

const QuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
});

const NominatimItemSchema = z.object({
  display_name: z.string().optional(),
  name: z.string().optional(),
  lat: z.string(),
  lon: z.string(),
});

const NominatimResponseSchema = z.array(NominatimItemSchema);

const MAX_CACHE_ENTRIES = 200;
const CACHE_TTL_MS = 86_400_000;
const NOMINATIM_MIN_INTERVAL_MS = 1050;

const cache = new Map<string, { expiresAt: number; results: GeocodeResult[] }>();
let lastExternalCallMs = 0;

function writeCache(key: string, results: GeocodeResult[]) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, results });
}

export async function GET(request: NextRequest) {
  const parsedQuery = QuerySchema.safeParse({
    q: request.nextUrl.searchParams.get('q') ?? '',
  });
  if (!parsedQuery.success) {
    return Response.json({ results: [] });
  }

  const { q } = parsedQuery.data;
  const key = q.toLowerCase();

  // 1. Always check offline curated gazetteer first for instant response
  const localMatches: GeocodeResult[] = KNOWN_PLACES.filter(
    (p) => p.name.toLowerCase().includes(key) || p.label.toLowerCase().includes(key),
  )
    .slice(0, 5)
    .map((p) => ({ ...p, source: 'gazetteer' as const }));

  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return Response.json({ results: cached.results });
  }

  // Exact offline hit avoids hammering Nominatim
  if (localMatches.some((m) => m.name.toLowerCase() === key)) {
    writeCache(key, localMatches);
    return Response.json({ results: localMatches });
  }

  // Respect OSM Nominatim 1 req/sec guideline; fall back gracefully if throttled or offline
  const now = Date.now();
  if (now - lastExternalCallMs < NOMINATIM_MIN_INTERVAL_MS) {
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

    const parsedBody = NominatimResponseSchema.safeParse(await res.json());
    if (!parsedBody.success) {
      return Response.json({ results: localMatches });
    }

    const remote: GeocodeResult[] = [];
    for (const item of parsedBody.data) {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        continue;
      }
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
    writeCache(key, finalResults);
    return Response.json({ results: finalResults });
  } catch {
    return Response.json({ results: localMatches });
  }
}

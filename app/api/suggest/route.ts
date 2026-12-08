import type { NextRequest } from 'next/server';
import { z } from 'zod';

export interface StopGuide {
  stop: string;
  source: 'gemini' | 'curated';
  placesToVisit: string[];
  localFood: string[];
  travelTip: string;
}

const StopQuerySchema = z.object({
  stop: z.string().trim().min(1).max(80),
});

const GeminiGuideSchema = z.object({
  placesToVisit: z.array(z.string().trim().min(1).max(160)).min(1).max(5),
  localFood: z.array(z.string().trim().min(1).max(160)).min(1).max(5),
  travelTip: z.string().trim().min(1).max(300),
});

const CURATED_GUIDES: Record<string, Omit<StopGuide, 'stop' | 'source'>> = {
  delhi: {
    placesToVisit: ['India Gate & Kartavya Path', 'Humayun’s Tomb', 'Qutub Minar & Hauz Khas Village'],
    localFood: ['Chandni Chowk Chole Bhature & Parathas', 'Butter Chicken & Kebabs', 'Daulat ki Chaat'],
    travelTip: 'Use Delhi Metro Airport/Yellow Line to beat road traffic before catching morning trains.',
  },
  'new delhi': {
    placesToVisit: ['India Gate & Kartavya Path', 'Humayun’s Tomb', 'Connaught Place & Agrasen ki Baoli'],
    localFood: ['Chole Bhature', 'Aloo Tikki Chaat', 'Kulfi Falooda'],
    travelTip: 'Arrive at New Delhi Railway Station 30 minutes early; platform entry differs between Ajmeri Gate and Paharganj sides.',
  },
  jaipur: {
    placesToVisit: ['Amer Fort & Nahargarh Sunset Point', 'Hawa Mahal & City Palace', 'Jantar Mantar & Johari Bazaar'],
    localFood: ['Dal Baati Churma', 'Pyaaz Kachori & Ghewar', 'Laal Maas / Ker Sangri'],
    travelTip: 'Start Amer Fort by 8:00 AM to avoid heat and tour-bus queues; club Jaigarh & Nahargarh on the return.',
  },
  ajmer: {
    placesToVisit: ['Ajmer Sharif Dargah', 'Ana Sagar Lake Promenade', 'Adhai Din Ka Jhonpra & Taragarh View'],
    localFood: ['Kadhi Kachori at Naya Bazaar', 'Sohan Halwa', 'Mawa Mithai'],
    travelTip: 'Ajmer to Pushkar ghat road (Snake Mountain pass) takes ~30 minutes by cab with scenic valley views.',
  },
  pushkar: {
    placesToVisit: ['Pushkar Lake & 52 Ghats at Sunset', 'Brahma Temple', 'Savitri Mata Hilltop Ropeway'],
    localFood: ['Malpua & Rabri', 'Wood-fired Cafe Falafel & Israeli Platters', 'Rose Lassi'],
    travelTip: 'Two-wheelers/scooters are great around Pushkar outskirts, while the main bazaar lanes are easiest on foot.',
  },
  udaipur: {
    placesToVisit: ['City Palace & Lake Pichola Boat Ride', 'Jagmandir & Gangaur Ghat', 'Sajjangarh Monsoon Palace'],
    localFood: ['Rajasthani Thali overlooking Lake Pichola', 'Mirchi Vada & Dabeli', 'Mewari Gatte ki Sabzi'],
    travelTip: 'Old City bridges restrict four-wheelers during evening hours — stay near Lal Ghat/Gangaur Ghat to walk everywhere.',
  },
  goa: {
    placesToVisit: ['Fontainhas Latin Quarter', 'Chapora Fort & Vagator Cliffs', 'Palolem & Cabo de Rama'],
    localFood: ['Goan Fish Curry Rice', 'Poi Bread & Cafreal', 'Bebinca'],
    travelTip: 'Rent licensed yellow-on-black-plate scooters or cabs and agree on return fuel levels up front.',
  },
  manali: {
    placesToVisit: ['Old Manali & Hadimba Temple', 'Solang Valley & Atal Tunnel', 'Jogini Waterfall Trek'],
    localFood: ['Himachali Siddu with Ghee', 'River Trout Fry', 'Hot Thukpa & Momos'],
    travelTip: 'Keep warm layers accessible on overnight Volvo buses and start Rohtang/Atal Tunnel drives before 7:30 AM.',
  },
};

const MAX_CACHE_ENTRIES = 150;
const guideCache = new Map<string, { expiresAt: number; guide: StopGuide }>();

function writeGuideCache(key: string, guide: StopGuide, ttlMs: number) {
  if (guideCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = guideCache.keys().next().value;
    if (oldest !== undefined) guideCache.delete(oldest);
  }
  guideCache.set(key, { expiresAt: Date.now() + ttlMs, guide });
}

export function buildFallbackGuide(stop: string): StopGuide {
  const key = stop.trim().toLowerCase();
  const match =
    CURATED_GUIDES[key] ??
    Object.entries(CURATED_GUIDES).find(([k]) => key.includes(k))?.[1];

  if (match) {
    return { stop, source: 'curated', ...match };
  }

  return {
    stop,
    source: 'curated',
    placesToVisit: [
      `${stop} Old Town & Heritage Landmarks`,
      `Popular Sunrise / Sunset Viewpoint in ${stop}`,
      `Local Craft & Evening Market Walk`,
    ],
    localFood: [
      `Regional Thali & Street Chaat Specialties`,
      `Traditional Breakfast Spot Loved by Locals`,
      `Signature Local Sweet & Tea Stall`,
    ],
    travelTip: `Pre-book intercity transport from ${stop} and share live arrival times in your TripSplit route notes.`,
  };
}

export async function GET(request: NextRequest) {
  const parsedStop = StopQuerySchema.safeParse({
    stop: request.nextUrl.searchParams.get('stop') ?? '',
  });
  if (!parsedStop.success) {
    return Response.json({ error: 'Missing or invalid stop parameter' }, { status: 400 });
  }

  const { stop } = parsedStop.data;
  const cacheKey = stop.toLowerCase();
  const cached = guideCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return Response.json({ guide: cached.guide });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const fallback = buildFallbackGuide(stop);
    writeGuideCache(cacheKey, fallback, 3_600_000);
    return Response.json({ guide: fallback });
  }

  try {
    const safeStop = stop.replace(/["\\\r\n]/g, ' ').trim();
    const prompt = `Give a concise group-trip travel guide for "${safeStop}". Respond ONLY as strict JSON with keys: "placesToVisit" (array of 3 short strings), "localFood" (array of 3 short strings), and "travelTip" (1 practical sentence). Never include prices or money calculations.`;

    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.4,
          },
        }),
        signal: AbortSignal.timeout(6000),
      },
    );

    if (!res.ok) {
      return Response.json({ guide: buildFallbackGuide(stop) });
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const validated = GeminiGuideSchema.safeParse(JSON.parse(rawText));

    if (validated.success) {
      const guide: StopGuide = {
        stop,
        source: 'gemini',
        placesToVisit: validated.data.placesToVisit.slice(0, 3),
        localFood: validated.data.localFood.slice(0, 3),
        travelTip: validated.data.travelTip,
      };
      writeGuideCache(cacheKey, guide, 86_400_000);
      return Response.json({ guide });
    }
  } catch {
    // Graceful fallback per PS §7
  }

  const fallback = buildFallbackGuide(stop);
  writeGuideCache(cacheKey, fallback, 3_600_000);
  return Response.json({ guide: fallback });
}

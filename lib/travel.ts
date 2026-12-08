/**
 * Pure travel & route helpers:
 *  - Travel mode metadata (all 6 required PS 4.2.3 modes + ferry/other)
 *  - Haversine great-circle distance
 *  - Deterministic travel duration estimation (no paid Maps API or LLM needed)
 *  - Curated offline coordinate gazetteer so popular Indian/global cities
 *    render on the map immediately even when offline or rate-limited.
 */

export const TRAVEL_MODES = [
  'car',
  'bus',
  'train',
  'flight',
  'bike',
  'walk',
  'ferry',
  'other',
] as const;

export type TravelMode = (typeof TRAVEL_MODES)[number];

export interface TravelModeMeta {
  mode: TravelMode;
  label: string;
  shortLabel: string;
  /** Typical effective speed in km/h (including stops/road winding factor). */
  avgSpeedKmh: number;
  /** Road/track detour multiplier relative to straight-line Haversine distance. */
  detourFactor: number;
  /** Fixed terminal/boarding overhead in minutes (e.g. airport check-in). */
  overheadMinutes: number;
  /** Stroke style on Leaflet map polyline. */
  dashArray?: string;
  color: string;
}

export const TRAVEL_MODE_META: Record<TravelMode, TravelModeMeta> = {
  car: {
    mode: 'car',
    label: 'Car / Cab',
    shortLabel: 'Cab',
    avgSpeedKmh: 55,
    detourFactor: 1.28,
    overheadMinutes: 10,
    color: '#4F46E5',
  },
  bus: {
    mode: 'bus',
    label: 'Bus',
    shortLabel: 'Bus',
    avgSpeedKmh: 45,
    detourFactor: 1.32,
    overheadMinutes: 20,
    color: '#EA580C',
  },
  train: {
    mode: 'train',
    label: 'Train',
    shortLabel: 'Train',
    avgSpeedKmh: 65,
    detourFactor: 1.22,
    overheadMinutes: 25,
    dashArray: '8 5',
    color: '#0D9488',
  },
  flight: {
    mode: 'flight',
    label: 'Flight',
    shortLabel: 'Flight',
    avgSpeedKmh: 650,
    detourFactor: 1.03,
    overheadMinutes: 110,
    dashArray: '4 8',
    color: '#0284C7',
  },
  bike: {
    mode: 'bike',
    label: 'Bike / Two-Wheeler',
    shortLabel: 'Bike',
    avgSpeedKmh: 42,
    detourFactor: 1.25,
    overheadMinutes: 5,
    color: '#7C3AED',
  },
  walk: {
    mode: 'walk',
    label: 'Walking',
    shortLabel: 'Walk',
    avgSpeedKmh: 4.5,
    detourFactor: 1.2,
    overheadMinutes: 0,
    dashArray: '2 6',
    color: '#16A34A',
  },
  ferry: {
    mode: 'ferry',
    label: 'Ferry / Boat',
    shortLabel: 'Ferry',
    avgSpeedKmh: 28,
    detourFactor: 1.1,
    overheadMinutes: 25,
    dashArray: '6 6',
    color: '#0891B2',
  },
  other: {
    mode: 'other',
    label: 'Other',
    shortLabel: 'Other',
    avgSpeedKmh: 50,
    detourFactor: 1.25,
    overheadMinutes: 10,
    color: '#64748B',
  },
};

export interface GeoPoint {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Straight-line great-circle distance in km (rounded to 1 decimal place). */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return Math.round(EARTH_RADIUS_KM * c * 10) / 10;
}

export interface LegEstimate {
  distanceKm: number;
  durationMinutes: number;
}

/** Deterministic route distance & travel-time estimate between two coordinates. */
export function estimateLeg(from: GeoPoint, to: GeoPoint, mode: TravelMode): LegEstimate {
  const meta = TRAVEL_MODE_META[mode];
  const airKm = haversineKm(from, to);
  const distanceKm = Math.round(airKm * meta.detourFactor * 10) / 10;
  const travelMins = (distanceKm / meta.avgSpeedKmh) * 60;
  const durationMinutes = Math.max(1, Math.round(travelMins + meta.overheadMinutes));
  return { distanceKm, durationMinutes };
}

/** Human-friendly duration formatting, e.g. '4h 35m' or '45m'. */
export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export interface KnownPlace {
  name: string;
  label: string;
  lat: number;
  lng: number;
}

/**
 * Offline gazetteer for instant zero-latency lookup & fallback when Nominatim
 * is offline or rate-limited.
 */
export const KNOWN_PLACES: readonly KnownPlace[] = [
  { name: 'Delhi', label: 'New Delhi, Delhi, India', lat: 28.6139, lng: 77.209 },
  { name: 'New Delhi', label: 'New Delhi, Delhi, India', lat: 28.6139, lng: 77.209 },
  { name: 'Jaipur', label: 'Jaipur, Rajasthan, India', lat: 26.9124, lng: 75.7873 },
  { name: 'Ajmer', label: 'Ajmer, Rajasthan, India', lat: 26.4499, lng: 74.6399 },
  { name: 'Pushkar', label: 'Pushkar, Rajasthan, India', lat: 26.4897, lng: 74.5511 },
  { name: 'Udaipur', label: 'Udaipur, Rajasthan, India', lat: 24.5854, lng: 73.7125 },
  { name: 'Jodhpur', label: 'Jodhpur, Rajasthan, India', lat: 26.2389, lng: 73.0243 },
  { name: 'Jaisalmer', label: 'Jaisalmer, Rajasthan, India', lat: 26.9157, lng: 70.9083 },
  { name: 'Mount Abu', label: 'Mount Abu, Rajasthan, India', lat: 24.5926, lng: 72.7156 },
  { name: 'Mumbai', label: 'Mumbai, Maharashtra, India', lat: 19.076, lng: 72.8777 },
  { name: 'Pune', label: 'Pune, Maharashtra, India', lat: 18.5204, lng: 73.8567 },
  { name: 'Goa', label: 'Panaji, Goa, India', lat: 15.4909, lng: 73.8278 },
  { name: 'Bengaluru', label: 'Bengaluru, Karnataka, India', lat: 12.9716, lng: 77.5946 },
  { name: 'Mysuru', label: 'Mysuru, Karnataka, India', lat: 12.2958, lng: 76.6394 },
  { name: 'Chennai', label: 'Chennai, Tamil Nadu, India', lat: 13.0827, lng: 80.2707 },
  { name: 'Puducherry', label: 'Puducherry, India', lat: 11.9416, lng: 79.8083 },
  { name: 'Kochi', label: 'Kochi, Kerala, India', lat: 9.9312, lng: 76.2673 },
  { name: 'Munnar', label: 'Munnar, Kerala, India', lat: 10.0889, lng: 77.0595 },
  { name: 'Hyderabad', label: 'Hyderabad, Telangana, India', lat: 17.385, lng: 78.4867 },
  { name: 'Kolkata', label: 'Kolkata, West Bengal, India', lat: 22.5726, lng: 88.3639 },
  { name: 'Darjeeling', label: 'Darjeeling, West Bengal, India', lat: 27.041, lng: 88.2663 },
  { name: 'Gangtok', label: 'Gangtok, Sikkim, India', lat: 27.3389, lng: 88.6065 },
  { name: 'Patna', label: 'Patna, Bihar, India', lat: 25.5941, lng: 85.1376 },
  { name: 'Varanasi', label: 'Varanasi, Uttar Pradesh, India', lat: 25.3176, lng: 82.9739 },
  { name: 'Agra', label: 'Agra, Uttar Pradesh, India', lat: 27.1767, lng: 78.0081 },
  { name: 'Rishikesh', label: 'Rishikesh, Uttarakhand, India', lat: 30.0869, lng: 78.2676 },
  { name: 'Manali', label: 'Manali, Himachal Pradesh, India', lat: 32.2432, lng: 77.1892 },
  { name: 'Shimla', label: 'Shimla, Himachal Pradesh, India', lat: 31.1048, lng: 77.1734 },
  { name: 'Leh', label: 'Leh, Ladakh, India', lat: 34.1526, lng: 77.5771 },
  { name: 'Srinagar', label: 'Srinagar, Jammu & Kashmir, India', lat: 34.0837, lng: 74.7973 },
];

export function lookupKnownPlace(query: string): KnownPlace | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    KNOWN_PLACES.find((p) => p.name.toLowerCase() === q) ??
    KNOWN_PLACES.find((p) => p.label.toLowerCase().startsWith(q)) ??
    null
  );
}

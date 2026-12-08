export interface RecentTripEntry {
  tripId: string;
  name: string;
  joinCode: string;
  myName?: string;
  isDemo?: boolean;
  lastVisitedAt: string;
}

const RECENT_TRIPS_KEY = 'tripsplit.recent_trips.v1';

export function getRecentTrips(): RecentTripEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.tripId === 'string' && typeof x.name === 'string');
  } catch {
    return [];
  }
}

export function saveRecentTrip(entry: Omit<RecentTripEntry, 'lastVisitedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getRecentTrips().filter((t) => t.tripId !== entry.tripId);
    const updated: RecentTripEntry[] = [
      { ...entry, lastVisitedAt: new Date().toISOString() },
      ...existing,
    ].slice(0, 10);
    window.localStorage.setItem(RECENT_TRIPS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore localStorage quota issues
  }
}

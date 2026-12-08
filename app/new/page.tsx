'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Compass } from 'lucide-react';
import { toast } from 'sonner';
import { parseMoney } from '@/lib/settlement';
import { rpcCreateTrip, rpcUpdateMember } from '@/lib/data/rpc';
import { getSavedDisplayName, setSavedDisplayName } from '@/lib/session';
import {
  estimateLeg,
  TRAVEL_MODES,
  TRAVEL_MODE_META,
  type TravelMode,
} from '@/lib/travel';
import { getCurrencySpec, SUPPORTED_CURRENCIES } from '@/lib/utils';
import { AvatarPicker } from '@/components/ui/AvatarPicker';
import { PlaceInput, type PlaceSelection } from '@/components/ui/PlaceInput';
import { Button, Card } from '@/components/ui/Primitives';

export default function NewTripPage() {
  const router = useRouter();

  const [tripName, setTripName] = useState('');
  const [myName, setMyName] = useState(() => getSavedDisplayName());
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  const [origin, setOrigin] = useState<PlaceSelection>({
    name: '',
    place_label: null,
    lat: null,
    lng: null,
  });
  const [destination, setDestination] = useState<PlaceSelection>({
    name: '',
    place_label: null,
    lat: null,
    lng: null,
  });
  const [legMode, setLegMode] = useState<TravelMode>('train');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() =>
    new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
  );
  const [currencyCode, setCurrencyCode] = useState('INR');
  const [budgetText, setBudgetText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tripName.trim()) {
      toast.error('Please give your trip a name.');
      return;
    }
    if (!myName.trim()) {
      toast.error('Please enter your name (you will be the Trip Admin).');
      return;
    }
    if (!origin.name.trim() || !destination.name.trim()) {
      toast.error('Please enter both an origin and a destination.');
      return;
    }
    if (endDate < startDate) {
      toast.error('End date cannot be earlier than start date.');
      return;
    }

    const cur = getCurrencySpec(currencyCode);
    let budgetMinor: number | null = null;
    if (budgetText.trim()) {
      const parsed = parseMoney(budgetText, cur);
      if (!parsed.ok || parsed.value <= 0) {
        toast.error(parsed.ok ? 'Budget must be positive.' : parsed.error.message);
        return;
      }
      budgetMinor = parsed.value;
    }

    const est =
      origin.lat !== null &&
      origin.lng !== null &&
      destination.lat !== null &&
      destination.lng !== null
        ? estimateLeg(
            { lat: origin.lat, lng: origin.lng },
            { lat: destination.lat, lng: destination.lng },
            legMode,
          )
        : null;

    setSubmitting(true);
    try {
      setSavedDisplayName(myName);
      const res = await rpcCreateTrip({
        name: tripName.trim(),
        startDate,
        endDate,
        currency: cur.code,
        currencyExponent: cur.exponent,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
        origin: {
          name: origin.name.trim(),
          place_label: origin.place_label,
          lat: origin.lat,
          lng: origin.lng,
        },
        destination: {
          name: destination.name.trim(),
          place_label: destination.place_label,
          lat: destination.lat,
          lng: destination.lng,
          leg_mode: legMode,
          leg_distance_km: est?.distanceKm ?? null,
          leg_duration_minutes: est?.durationMinutes ?? null,
        },
        myName: myName.trim(),
        budgetMinor,
      });

      if (myAvatarUrl) {
        await rpcUpdateMember({
          memberId: res.member_id,
          expectedVersion: 1,
          patch: { avatar_url: myAvatarUrl },
        }).catch(() => undefined);
      }

      toast.success(`Trip created! Invite code: ${res.join_code}`);
      router.push(`/t/${res.trip_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create trip');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background px-4 py-8">
      <div className="mx-auto max-w-xl">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>

        <Card className="mt-4 p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-foreground">Create a Group Trip</h1>
              <p className="text-xs text-muted-foreground">
                You can add intermediate stops and invite friends right after creating.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="trip-name" className="mb-1.5 block text-xs font-medium">
                  Trip Name *
                </label>
                <input
                  id="trip-name"
                  type="text"
                  required
                  maxLength={80}
                  value={tripName}
                  onChange={(e) => setTripName(e.target.value)}
                  placeholder="e.g. Rajasthan Winter Trip"
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="my-name" className="mb-1.5 block text-xs font-medium">
                  Your Name (Trip Admin) *
                </label>
                <input
                  id="my-name"
                  type="text"
                  required
                  maxLength={40}
                  value={myName}
                  onChange={(e) => setMyName(e.target.value)}
                  placeholder="e.g. Aman"
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface-muted/50 p-3">
              <div className="mb-1.5 text-xs font-medium text-foreground">
                Your Profile Picture / Icon (Optional)
              </div>
              <AvatarPicker
                name={myName || 'Admin'}
                value={myAvatarUrl}
                onChange={setMyAvatarUrl}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <PlaceInput
                id="origin-input"
                label="Origin *"
                placeholder="e.g. Delhi"
                required
                value={origin}
                onChange={setOrigin}
              />
              <PlaceInput
                id="dest-input"
                label="Final Destination *"
                placeholder="e.g. Udaipur"
                required
                value={destination}
                onChange={setDestination}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium">
                Initial Travel Mode (you can add stops &amp; per-leg modes next)
              </label>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {TRAVEL_MODES.slice(0, 6).map((m) => {
                  const meta = TRAVEL_MODE_META[m];
                  const selected = legMode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setLegMode(m)}
                      className={`h-9 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-border bg-surface text-foreground hover:bg-surface-muted'
                      }`}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="start-date" className="mb-1.5 block text-xs font-medium">
                  Start Date *
                </label>
                <input
                  id="start-date"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (endDate < e.target.value) setEndDate(e.target.value);
                  }}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="end-date" className="mb-1.5 block text-xs font-medium">
                  End Date *
                </label>
                <input
                  id="end-date"
                  type="date"
                  required
                  min={startDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="currency-select" className="mb-1.5 block text-xs font-medium">
                  Base Currency *
                </label>
                <select
                  id="currency-select"
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="budget-input" className="mb-1.5 block text-xs font-medium">
                  Group Budget (Optional)
                </label>
                <input
                  id="budget-input"
                  type="text"
                  inputMode="decimal"
                  value={budgetText}
                  onChange={(e) => setBudgetText(e.target.value)}
                  placeholder="e.g. 25000"
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="pt-2">
              <Button type="submit" size="lg" className="w-full" loading={submitting}>
                Create Trip &amp; Get Invite Link
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}

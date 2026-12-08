'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  Sparkles,
  UserPlus,
  MapPin,
  Bike,
  Lock,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import {
  rpcAddMember,
  rpcAddStop,
  rpcCloseTrip,
  rpcSaveExpense,
} from '@/lib/data/rpc';
import { lookupKnownPlace } from '@/lib/travel';
import { Button, Badge } from '@/components/ui/Primitives';

export function GuidedDemoBanner({ onOpenInvite }: { onOpenInvite: () => void }) {
  const router = useRouter();
  const { bundle, isAdmin, isClosed, refresh } = useTrip();
  const [expanded, setExpanded] = useState(true);
  const [busyStep, setBusyStep] = useState<string | null>(null);

  if (!bundle.trip.is_demo) return null;

  const hasAjmer = bundle.stops.some((s) => s.name.toLowerCase().includes('ajmer'));
  const lateJoiner = bundle.members.find(
    (m) => m.display_name.toLowerCase() === 'neha' || m.join_order >= 3,
  );
  const hasScooter = bundle.expenses.some(
    (e) =>
      e.title.toLowerCase().includes('scooter') ||
      (e.occurred_on > bundle.trip.start_date && e.amount_minor === 120000),
  );

  const completedCount = [true, hasAjmer, Boolean(lateJoiner), hasScooter, isClosed].filter(
    Boolean,
  ).length;

  const quickInsertAjmer = async () => {
    const jaipur = bundle.stops.find((s) => s.name.toLowerCase().includes('jaipur'));
    const place = lookupKnownPlace('Ajmer');
    setBusyStep('ajmer');
    try {
      await rpcAddStop({
        tripId: bundle.trip.id,
        afterStopId: jaipur?.id ?? bundle.stops[0]?.id ?? null,
        stop: {
          name: 'Ajmer',
          place_label: place?.label ?? 'Ajmer, Rajasthan, India',
          lat: place?.lat ?? 26.4499,
          lng: place?.lng ?? 74.6399,
          leg_mode: 'car',
          leg_duration_minutes: 155,
          leg_distance_km: 135,
          stay_minutes: 360,
          notes: 'Added mid-route on Day 3 between Jaipur and Pushkar',
        },
      });
      await refresh();
      toast.success('Inserted Ajmer between Jaipur and Pushkar!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not insert Ajmer');
    } finally {
      setBusyStep(null);
    }
  };

  const quickJoinNeha = async () => {
    setBusyStep('neha');
    try {
      await rpcAddMember({
        tripId: bundle.trip.id,
        displayName: 'Neha',
        joinedAt: new Date().toISOString(),
      });
      await refresh();
      toast.success('Neha joined today (Day 4)! Earlier expenses stay 3-way.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add Neha');
    } finally {
      setBusyStep(null);
    }
  };

  const quickAddScooter = async () => {
    const karan =
      bundle.members.find((m) => m.display_name.toLowerCase() === 'karan') ?? bundle.members[0];
    const pushkar = bundle.stops.find((s) => s.name.toLowerCase().includes('pushkar'));
    const todayIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: bundle.trip.timezone || 'Asia/Kolkata',
    }).format(new Date());

    setBusyStep('scooter');
    try {
      await rpcSaveExpense({
        tripId: bundle.trip.id,
        expense: {
          title: 'Scooter Rental in Pushkar',
          amount_minor: 120000,
          category: 'transport',
          occurred_on: todayIst,
          paid_by: karan.id,
          split_type: 'equal',
          split_scope: 'everyone',
          is_fixed: false,
          stop_id: pushkar?.id ?? null,
          notes: 'Day 4 scooter rental — split among all 4 active members',
        },
        splits: [],
      });
      await refresh();
      toast.success('Added Karan’s ₹1,200 Day-4 scooter rental!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add scooter expense');
    } finally {
      setBusyStep(null);
    }
  };

  const quickCloseTrip = async () => {
    setBusyStep('close');
    try {
      await rpcCloseTrip(bundle.trip.id);
      await refresh();
      toast.success('Trip closed! Displaying End-of-Trip Analysis & Final Settlement...');
      router.push(`/t/${bundle.trip.id}/report`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not close trip');
    } finally {
      setBusyStep(null);
    }
  };

  return (
    <div className="mb-5 rounded-2xl border border-indigo-500/30 bg-indigo-500/[0.06] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <span className="text-sm font-semibold text-foreground">
            Evaluator Walkthrough — Rajasthan Scenario
          </span>
          <Badge tone="indigo">{completedCount}/5 Steps Complete</Badge>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 cursor-pointer"
        >
          {expanded ? 'Hide steps' : 'Show steps'}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-2.5 text-xs">
          <p className="text-muted-foreground">
            Perform each step yourself in the tabs (or across 2 browser windows to see live Realtime
            sync), or use the 1-click buttons below. You can also switch personas in the top bar!
          </p>

          <div className="grid gap-2">
            {/* Step 1 */}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-surface/80 px-3 py-2 border border-border/70">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  <strong>1–4. Seeded Day 1–2:</strong> Delhi → Jaipur → Pushkar → Udaipur, Hotel
                  (₹9,000 fixed) &amp; Dinner (₹2,400).
                </span>
              </div>
            </div>

            {/* Step 2 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/80 px-3 py-2 border border-border/70">
              <div className="flex items-center gap-2">
                {hasAjmer ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <strong>5. Mid-route stop:</strong> Insert <em>Ajmer</em> between Jaipur and
                  Pushkar.
                </span>
              </div>
              {!hasAjmer && !isClosed && (
                <div className="flex items-center gap-1.5">
                  <Link
                    href={`/t/${bundle.trip.id}/route`}
                    className="text-indigo-600 hover:underline font-medium px-2 py-1"
                  >
                    Do in Route →
                  </Link>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyStep === 'ajmer'}
                    onClick={quickInsertAjmer}
                  >
                    <MapPin className="h-3 w-3" /> 1-Click Insert
                  </Button>
                </div>
              )}
            </div>

            {/* Step 3 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/80 px-3 py-2 border border-border/70">
              <div className="flex items-center gap-2">
                {lateJoiner ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <strong>6. Late joiner (Day 4 = Today):</strong> Open Invite link in an incognito
                  tab as <em>Neha</em>.
                </span>
              </div>
              {!lateJoiner && !isClosed && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onOpenInvite}
                    className="text-indigo-600 hover:underline font-medium px-2 py-1 cursor-pointer"
                  >
                    Open Invite Link →
                  </button>
                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyStep === 'neha'}
                      onClick={quickJoinNeha}
                    >
                      <UserPlus className="h-3 w-3" /> 1-Click Add Neha
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Step 4 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/80 px-3 py-2 border border-border/70">
              <div className="flex items-center gap-2">
                {hasScooter ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <strong>7. Day-4 Expense:</strong> Karan pays ₹1,200 scooter rental (Neha joins
                  Day-4 split only, ₹0 for Day 1–2).
                </span>
              </div>
              {!hasScooter && !isClosed && (
                <div className="flex items-center gap-1.5">
                  <Link
                    href={`/t/${bundle.trip.id}/expenses`}
                    className="text-indigo-600 hover:underline font-medium px-2 py-1"
                  >
                    Add Manually →
                  </Link>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyStep === 'scooter'}
                    onClick={quickAddScooter}
                  >
                    <Bike className="h-3 w-3" /> 1-Click Add ₹1,200
                  </Button>
                </div>
              )}
            </div>

            {/* Step 5 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/80 px-3 py-2 border border-border/70">
              <div className="flex items-center gap-2">
                {isClosed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <strong>9. Close Trip &amp; Settle:</strong> Lock trip &amp; view category/day
                  charts + minimal settlement.
                </span>
              </div>
              {isClosed ? (
                <Link
                  href={`/t/${bundle.trip.id}/report`}
                  className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline px-2 py-1"
                >
                  Open Final Report →
                </Link>
              ) : (
                isAdmin && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyStep === 'close'}
                    onClick={quickCloseTrip}
                  >
                    <Lock className="h-3 w-3" /> Close Trip
                  </Button>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

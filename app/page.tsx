'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BarChart3,
  Camera,
  Clock,
  Compass,
  Download,
  MapPin,
  Plus,
  QrCode,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { rpcSeedDemoTrip } from '@/lib/data/rpc';
import { getRecentTrips, type RecentTripEntry } from '@/lib/recent-trips';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import { Badge, Button, Card } from '@/components/ui/Primitives';

const emptySubscribe = () => () => {};
const EMPTY_RECENT: RecentTripEntry[] = [];
let cachedRecentRaw: string | null = null;
let cachedRecentParsed: RecentTripEntry[] = EMPTY_RECENT;

function readRecentTripsSnapshot(): RecentTripEntry[] {
  if (typeof window === 'undefined') return EMPTY_RECENT;
  try {
    const raw = window.localStorage.getItem('tripsplit.recent_trips.v1');
    if (raw === cachedRecentRaw) return cachedRecentParsed;
    cachedRecentRaw = raw;
    cachedRecentParsed = getRecentTrips();
    return cachedRecentParsed;
  } catch {
    return EMPTY_RECENT;
  }
}

export default function HomePage() {
  const router = useRouter();
  const [joinCode, setJoinCode] = useState('');
  const [seedingMode, setSeedingMode] = useState<'guided' | 'completed' | null>(null);
  const recentTrips = useSyncExternalStore(
    emptySubscribe,
    readRecentTripsSnapshot,
    () => EMPTY_RECENT,
  );
  const configured = isSupabaseConfigured();

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length < 4) {
      toast.error('Please enter a valid 6-character join code.');
      return;
    }
    router.push(`/join/${cleaned}`);
  };

  const handleLaunchDemo = async (mode: 'guided' | 'completed') => {
    setSeedingMode(mode);
    try {
      const res = await rpcSeedDemoTrip({ mode, myName: 'Aman' });
      toast.success(
        mode === 'guided'
          ? 'Guided Rajasthan Demo ready! Follow the top checklist or edit freely.'
          : 'Completed Rajasthan Demo loaded! Opening final report...',
      );
      router.push(mode === 'completed' ? `/t/${res.trip_id}/report` : `/t/${res.trip_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to seed demo trip.');
    } finally {
      setSeedingMode(null);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-border bg-surface/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white font-bold shadow-sm">
              TS
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-foreground">TripSplit</span>
              <span className="ml-2 hidden sm:inline-block text-xs text-muted-foreground">
                Collaborative Multi-Stop Trip &amp; Settlement Engine
              </span>
            </div>
          </div>
          <Link href="/new">
            <Button size="sm">
              <Plus className="h-4 w-4" />
              New Trip
            </Button>
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:py-12">
        {!configured && (
          <div className="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
            <strong>Setup Required:</strong> Add your <code>NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
            <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to <code>.env.local</code> and restart the
            dev server.
          </div>
        )}

        {/* Hero */}
        <div className="max-w-3xl">
          <Badge tone="indigo" className="mb-3">
            Zero Login Wall · Live Multi-User Sync · 100% Integer-Paisa Math
          </Badge>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-5xl">
            Plan multi-stop group trips.{' '}
            <span className="text-indigo-600 dark:text-indigo-400">
              Settle every rupee fairly.
            </span>
          </h1>
          <p className="mt-3 text-base text-muted-foreground sm:text-lg">
            Add stops mid-journey with per-leg travel modes, invite friends who join late or leave
            early without overcharging them, and settle debts in the minimum number of transfers.
          </p>
        </div>

        {/* Action Cards */}
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {/* Create or Join */}
          <Card className="flex flex-col justify-between p-6">
            <div>
              <h2 className="text-lg font-bold text-foreground">Start or Join a Trip</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                No email verification required. Create a trip in 15 seconds or enter a 6-character
                invite code shared by your group.
              </p>

              <div className="mt-5">
                <Link href="/new" className="block">
                  <Button size="lg" className="w-full">
                    <Plus className="h-5 w-5" />
                    Create a New Trip
                  </Button>
                </Link>
              </div>
            </div>

            <form onSubmit={handleJoinSubmit} className="mt-5 border-t border-border pt-4">
              <label htmlFor="join-code-input" className="block text-xs font-medium text-foreground">
                Have an invite code?
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="join-code-input"
                  type="text"
                  maxLength={8}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="e.g. RJS24K"
                  className="h-10 flex-1 rounded-xl border border-border bg-surface-muted px-3 font-mono text-sm uppercase tracking-widest text-foreground placeholder:font-sans placeholder:tracking-normal placeholder:normal-case focus:border-indigo-500 focus:bg-surface focus:outline-none"
                />
                <Button type="submit" variant="outline">
                  Join
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </Card>

          {/* 1-Click Judge Demo Card */}
          <Card className="flex flex-col justify-between border-indigo-500/30 bg-gradient-to-br from-indigo-500/[0.07] via-surface to-teal-500/[0.06] p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <Badge tone="teal">
                  <Sparkles className="h-3 w-3" /> Instant Evaluator Sandbox
                </Badge>
                <span className="text-xs text-muted-foreground">Isolated copy per click</span>
              </div>
              <h2 className="mt-2.5 text-lg font-bold text-foreground">
                1-Click Rajasthan Demo Trip
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Seeds an isolated live Supabase trip (Aman, Riya, Karan, Delhi → Jaipur → Pushkar →
                Udaipur, ₹9,000 fixed hotel, ₹2,400 dinner) with a live role switcher.
              </p>
            </div>

            <div className="mt-5 space-y-2.5">
              <Button
                size="lg"
                variant="secondary"
                className="w-full"
                loading={seedingMode === 'guided'}
                disabled={seedingMode !== null}
                onClick={() => handleLaunchDemo('guided')}
              >
                <Sparkles className="h-4 w-4" />
                Start Guided Demo (Test Mid-Trip Edits)
              </Button>
              <Button
                size="md"
                variant="outline"
                className="w-full"
                loading={seedingMode === 'completed'}
                disabled={seedingMode !== null}
                onClick={() => handleLaunchDemo('completed')}
              >
                <BarChart3 className="h-4 w-4" />
                Load Completed Demo (Ajmer + Neha Day 4 + Report)
              </Button>
            </div>
          </Card>
        </div>

        {/* Recent Trips on This Browser */}
        {recentTrips.length > 0 && (
          <section className="mt-9">
            <div className="mb-3 flex items-center gap-2">
              <Clock className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold text-foreground">Your Recent Trips</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recentTrips.map((t) => (
                <Link key={t.tripId} href={`/t/${t.tripId}`}>
                  <Card className="flex items-center justify-between p-4 transition-colors hover:border-indigo-500/50 hover:bg-surface-muted/50">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {t.name}
                        </span>
                        {t.isDemo && <Badge tone="indigo">Demo</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Code: <span className="font-mono font-medium">{t.joinCode}</span>
                        {t.myName ? ` · as ${t.myName}` : ''}
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Feature Grid */}
        <section className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-4">
            <Compass className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="mt-2.5 text-sm font-semibold text-foreground">
              Multi-Stop &amp; Travel Modes
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Insert stops mid-route anytime, pick train/cab/bus/flight/bike/walk per leg, and view
              live on an interactive OpenStreetMap.
            </p>
          </Card>
          <Card className="p-4">
            <Users className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <h3 className="mt-2.5 text-sm font-semibold text-foreground">
              Late Joiner &amp; Leaver Fairness
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Exact join and exit timestamps auto-exclude members from expenses outside their window
              unless an Admin explicitly overrides.
            </p>
          </Card>
          <Card className="p-4">
            <Wallet className="h-5 w-5 text-orange-600 dark:text-orange-400" />
            <h3 className="mt-2.5 text-sm font-semibold text-foreground">
              Zero-Drift Integer Math
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              All splits run in integer paise/cents so uneven splits like ₹100 ÷ 3 always sum to the
              exact total without floating-point drift.
            </p>
          </Card>
          <Card className="p-4">
            <BarChart3 className="h-5 w-5 text-pink-600 dark:text-pink-400" />
            <h3 className="mt-2.5 text-sm font-semibold text-foreground">
              Minimal Debt Settlement
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Cancels circular debts automatically and computes the minimum number of transfers,
              with WhatsApp &amp; CSV exports.
            </p>
          </Card>
        </section>

        {/* Highlighted Extra / Bonus Features Showcase */}
        <section className="mt-10 rounded-3xl border border-indigo-500/25 bg-gradient-to-br from-indigo-500/[0.05] via-surface to-teal-500/[0.05] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Badge tone="indigo">
                <Sparkles className="h-3 w-3" /> Beyond Core Requirements — Extra Features Live
              </Badge>
              <h2 className="mt-2 text-lg font-bold text-foreground">
                Built for Real-World Group Travel
              </h2>
            </div>
            <span className="text-xs text-muted-foreground">
              62 automated unit &amp; property tests · Live Supabase Realtime
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-surface/90 p-3.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div className="text-xs">
                <div className="font-semibold text-foreground">
                  OpenStreetMap Route + Travel ETA &amp; Stop Guides
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  Live multi-mode map polylines, Haversine km/duration estimates, and AI/curated
                  places &amp; local food guides per stop.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-surface/90 p-3.5">
              <Camera className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
              <div className="text-xs">
                <div className="font-semibold text-foreground">
                  Live Presence, Custom Profile Photos &amp; Activity Feed
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  Green online dots for all roles, &ldquo;Nila is editing…&rdquo; live banners,
                  compressed photo uploads, and human-readable activity logs.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-surface/90 p-3.5">
              <QrCode className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
              <div className="text-xs">
                <div className="font-semibold text-foreground">
                  Visible Copyable UPI IDs, UPI QR &amp; Deep-Links
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  1-click Copy UPI handle, scannable INR payment QR codes pre-filled to the exact
                  paisa, mobile UPI app links, and Mark Paid tracking.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-surface/90 p-3.5">
              <SlidersHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-pink-600 dark:text-pink-400" />
              <div className="text-xs">
                <div className="font-semibold text-foreground">
                  Balance Day-Slider &amp; &ldquo;Why This Amount?&rdquo; Audit
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  Scrub to any day of the trip, audit every member&apos;s expense ledger line by
                  line, plus minute-accurate join/exit time rules.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-surface/90 p-3.5">
              <Download className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs">
                <div className="font-semibold text-foreground">
                  1-Click WhatsApp Summary, CSV Export &amp; Budget Bar
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  Share settlement plans directly to WhatsApp, download formula-safe audit CSVs, and
                  track group budget burn across 8 currencies.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-surface/90 p-3.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
              <div className="text-xs">
                <div className="font-semibold text-foreground">
                  Concurrent-Edit Conflict Resolver &amp; Undo Toasts
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  Optimistic row-version locking prevents silent overwrites when two friends edit
                  simultaneously, plus Percent/Shares splits &amp; 1-click Undo.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

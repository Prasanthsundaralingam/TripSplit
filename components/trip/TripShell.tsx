'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  Compass,
  LayoutDashboard,
  Lock,
  Receipt,
  Settings,
  Share2,
  Unlock,
  Users,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { InviteModal } from '@/components/trip/InviteModal';
import { ProfileModal } from '@/components/trip/ProfileModal';
import { GuidedDemoBanner } from '@/components/trip/GuidedDemoBanner';
import { rpcDemoSwitchIdentity, rpcReopenTrip } from '@/lib/data/rpc';
import { Avatar, Badge, Button } from '@/components/ui/Primitives';
import { cn } from '@/lib/utils';

export function TripShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { bundle, me, isAdmin, isClosed, peers, onlineMemberIds, realtimeStatus, refresh } =
    useTrip();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);

  const base = `/t/${bundle.trip.id}`;
  const navItems = [
    { href: base, label: 'Overview', icon: LayoutDashboard, exact: true },
    { href: `${base}/route`, label: 'Route', icon: Compass, exact: false },
    { href: `${base}/expenses`, label: 'Expenses', icon: Receipt, exact: false },
    { href: `${base}/balances`, label: 'Balances', icon: Wallet, exact: false },
    { href: `${base}/report`, label: 'Report', icon: BarChart3, exact: false },
    { href: `${base}/settings`, label: 'Settings', icon: Settings, exact: false },
  ];

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname.startsWith(href);

  const activeEditors = peers.filter((p) => p.editingLabel && p.memberId !== me?.id);

  const handleDemoSwitch = async (memberId: string) => {
    if (memberId === me?.id) return;
    setSwitchingId(memberId);
    try {
      const target = await rpcDemoSwitchIdentity(memberId);
      await refresh();
      toast.success(`Switched view to ${target.display_name} (${target.role})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not switch persona');
    } finally {
      setSwitchingId(null);
    }
  };

  const handleReopen = async () => {
    setReopening(true);
    try {
      await rpcReopenTrip(bundle.trip.id);
      await refresh();
      toast.success('Trip reopened for edits.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not reopen trip');
    } finally {
      setReopening(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-background pb-20 md:pb-8">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur-md">
        <div className="mx-auto max-w-5xl px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/"
                  className="text-xs font-bold tracking-tight text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  TripSplit
                </Link>
                <span className="text-muted-foreground">/</span>
                <h1 className="truncate text-base font-bold text-foreground sm:text-lg">
                  {bundle.trip.name}
                </h1>
                {isClosed ? (
                  <Badge tone="amber">
                    <Lock className="h-3 w-3" /> Closed
                  </Badge>
                ) : (
                  <Badge tone={realtimeStatus === 'live' ? 'green' : 'neutral'}>
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        realtimeStatus === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400',
                      )}
                    />
                    {realtimeStatus === 'live'
                      ? `${onlineMemberIds.size} Online`
                      : 'Syncing'}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {bundle.trip.start_date} → {bundle.trip.end_date} · {bundle.trip.currency} ·{' '}
                {bundle.members.length} members
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Group Presence Avatars (visible on BOTH mobile and desktop!) */}
              <div className="flex -space-x-1.5">
                {bundle.members.slice(0, 6).map((m) => (
                  <Avatar
                    key={m.id}
                    name={`${m.display_name} (${m.role === 'admin' ? 'Admin' : 'Member'})`}
                    color={m.color}
                    avatarUrl={m.avatar_url}
                    size="xs"
                    online={onlineMemberIds.has(m.id)}
                    inactive={Boolean(m.left_at)}
                  />
                ))}
              </div>

              {/* Active Signed-In User Chip (Always visible up front!) */}
              {me && !bundle.trip.is_demo && (
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  title="Tap to edit your name, photo, or UPI ID"
                  className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-muted/80 px-2.5 py-1 text-xs font-semibold text-foreground hover:border-indigo-500 hover:bg-surface cursor-pointer"
                >
                  <Avatar
                    name={me.display_name}
                    color={me.color}
                    avatarUrl={me.avatar_url}
                    size="xs"
                    online={onlineMemberIds.has(me.id)}
                  />
                  <span className="max-w-[7rem] truncate">{me.display_name}</span>
                  <span className="rounded-md bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                    {me.role === 'admin' ? 'Admin' : 'Member'}
                  </span>
                </button>
              )}

              {/* Demo Role Switcher */}
              {bundle.trip.is_demo && (
                <div className="flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1">
                  <Users className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <label htmlFor="demo-persona-select" className="sr-only">
                    Switch demo user role
                  </label>
                  <select
                    id="demo-persona-select"
                    value={me?.id ?? ''}
                    disabled={Boolean(switchingId)}
                    onChange={(e) => handleDemoSwitch(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-indigo-900 dark:text-indigo-200 focus:outline-none cursor-pointer"
                  >
                    {bundle.members.map((m) => (
                      <option key={m.id} value={m.id} className="bg-surface text-foreground">
                        As {m.display_name} ({m.role === 'admin' ? 'Admin' : 'Member'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <Button size="sm" variant="outline" onClick={() => setInviteOpen(true)}>
                <Share2 className="h-3.5 w-3.5" />
                <span>Invite</span>
                <span className="hidden sm:inline font-mono text-[11px] text-muted-foreground">
                  ({bundle.trip.join_code})
                </span>
              </Button>
            </div>
          </div>

          {/* Live Peer Editing Indicator */}
          {activeEditors.length > 0 && (
            <div className="mt-2 flex items-center gap-2 rounded-lg bg-teal-500/10 px-3 py-1 text-xs text-teal-800 dark:text-teal-300">
              <span className="h-2 w-2 rounded-full bg-teal-500 animate-ping" />
              <span>
                {activeEditors.map((p) => `${p.name} is ${p.editingLabel}`).join(' · ')}
              </span>
            </div>
          )}

          {/* Desktop Navigation Tabs */}
          <nav
            aria-label="Trip sections"
            className="mt-3 hidden md:flex items-center gap-1 -mb-3 overflow-x-auto"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors',
                    active
                      ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Closed Trip Notice */}
      {isClosed && (
        <div className="border-b border-amber-500/30 bg-amber-500/10">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
            <span className="font-medium text-amber-900 dark:text-amber-200">
              This trip is closed — expenses and stops are locked for final settlement.
            </span>
            <div className="flex items-center gap-2">
              <Link
                href={`${base}/report`}
                className="font-semibold text-amber-900 underline dark:text-amber-200"
              >
                View Final Analysis &amp; Settlement →
              </Link>
              {isAdmin && (
                <Button size="sm" variant="outline" loading={reopening} onClick={handleReopen}>
                  <Unlock className="h-3.5 w-3.5" /> Reopen
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5">
        <GuidedDemoBanner onOpenInvite={() => setInviteOpen(true)} />
        {children}
      </main>

      {/* Mobile Sticky Bottom Navigation */}
      <nav
        aria-label="Mobile trip navigation"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-border bg-surface/95 backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-6">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href, item.exact);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-medium transition-colors',
                  active
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className={cn('h-4 w-4', active && 'stroke-[2.5]')} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        tripName={bundle.trip.name}
        joinCode={bundle.trip.join_code}
      />

      <ProfileModal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        me={me}
        onSaved={refresh}
      />
    </div>
  );
}

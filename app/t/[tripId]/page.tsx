'use client';

import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Compass,
  Copy,
  Plus,
  Receipt,
  Users,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { formatMoney, localDateOf, tripDayNumber } from '@/lib/settlement';
import { TRAVEL_MODE_META, type TravelMode } from '@/lib/travel';
import { Avatar, Badge, Button, Card } from '@/components/ui/Primitives';

function describeActivity(
  verb: string,
  actorName: string,
  details: Record<string, unknown>,
  formatAmt: (minor: number) => string,
): string {
  const name = typeof details.name === 'string' ? details.name : '';
  const title = typeof details.title === 'string' ? details.title : '';
  const amt =
    typeof details.amount_minor === 'number' ? ` (${formatAmt(details.amount_minor)})` : '';

  switch (verb) {
    case 'trip.created':
      return `${actorName} created the trip`;
    case 'trip.demo_seeded':
      return 'Demo scenario initialized';
    case 'trip.updated': {
      const fields: string[] = [];
      if ('name' in details) fields.push('name');
      if ('start_date' in details || 'end_date' in details) fields.push('dates');
      if ('budget_minor' in details) fields.push('budget');
      return fields.length > 0
        ? `${actorName} updated trip settings (${fields.join(', ')})`
        : `${actorName} updated the trip settings`;
    }
    case 'trip.closed':
      return `${actorName} closed the trip for final settlement`;
    case 'trip.reopened':
      return `${actorName} reopened the trip`;
    case 'trip.code_regenerated':
      return `${actorName} rotated the trip invite code`;
    case 'member.joined':
      return details.custom_join_time
        ? `${name || actorName} joined via invite link (recorded actual join date)`
        : `${name || actorName} joined the trip via invite link`;
    case 'member.claimed':
      return `${name || actorName} linked their device`;
    case 'member.added':
      return `${actorName} added ${name} to the group`;
    case 'member.updated': {
      const patch =
        details.patch && typeof details.patch === 'object'
          ? (details.patch as Record<string, unknown>)
          : {};
      const isSelf = !name || name === actorName;
      if ('role' in patch) {
        const nextRole = patch.role === 'admin' ? 'Admin' : 'Member';
        return `${actorName} changed ${name || 'a member'}’s role to ${nextRole}`;
      }
      if ('joined_at' in patch && Object.keys(patch).length === 1) {
        return `${actorName} updated ${isSelf ? 'their' : `${name}’s`} join date/time`;
      }
      const changed: string[] = [];
      if ('upi_id' in patch) changed.push('UPI ID');
      if ('avatar_changed' in patch || 'avatar_url' in patch) changed.push('photo');
      if ('display_name' in patch) changed.push('name');
      if (isSelf) {
        return changed.length > 0
          ? `${actorName} updated their profile (${changed.join(', ')})`
          : `${actorName} updated their profile`;
      }
      return changed.length > 0
        ? `${actorName} updated ${name}’s profile (${changed.join(', ')})`
        : `${actorName} updated ${name}’s profile`;
    }
    case 'member.left':
      return `${actorName} marked ${name} as left early`;
    case 'member.returned':
      return `${actorName} marked ${name} as active again`;
    case 'member.unlinked':
      return `${actorName} unlinked ${name || 'a member'}’s device`;
    case 'stop.inserted':
      return `${actorName} added stop "${name}"`;
    case 'stop.mode_changed': {
      const rawMode = String(details.leg_mode ?? '') as TravelMode;
      const modeLabel = TRAVEL_MODE_META[rawMode]?.label ?? rawMode;
      return `${actorName} changed travel mode for "${name}" to ${modeLabel}`;
    }
    case 'stop.updated':
      return `${actorName} updated stop "${name}"`;
    case 'stop.moved':
      return `${actorName} reordered stop "${name}"`;
    case 'stop.deleted':
      return `${actorName} removed stop "${name}"`;
    case 'stop.restored':
      return `${actorName} restored stop "${name}"`;
    case 'expense.created':
      return `${actorName} added expense "${title}"${amt}`;
    case 'expense.updated':
      return `${actorName} edited expense "${title}"${amt}`;
    case 'expense.deleted':
      return `${actorName} deleted expense "${title}"${amt}`;
    case 'expense.restored':
      return `${actorName} restored expense "${title}"${amt}`;
    case 'payment.recorded':
      return `${actorName} recorded a settle-up payment${amt}`;
    case 'payment.deleted':
      return `${actorName} removed a recorded payment${amt}`;
    default: {
      const human = verb.replace(/[._]/g, ' ').trim();
      return `${actorName} performed ${human}`;
    }
  }
}

export default function TripOverviewPage() {
  const {
    bundle,
    me,
    currency,
    engineCtx,
    balanceSheet,
    report,
    memberNames,
    onlineMemberIds,
    isClosed,
  } = useTrip();
  const base = `/t/${bundle.trip.id}`;
  const fmt = (minor: number) => formatMoney(minor, currency);

  const myBalance = me
    ? balanceSheet.balances.find((b) => b.memberId === me.id) ?? null
    : null;

  const budgetMinor = bundle.trip.budget_minor;
  const budgetPct =
    budgetMinor && budgetMinor > 0
      ? Math.min(100, Math.round((balanceSheet.total / budgetMinor) * 100))
      : null;

  return (
    <div className="space-y-6">
      {/* Top KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        {/* Personal Net Balance */}
        <Card className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>{me ? `${me.display_name}’s Net Balance` : 'Your Net Balance'}</span>
            <Wallet className="h-4 w-4 text-indigo-500" />
          </div>
          {myBalance ? (
            <>
              <div
                className={`mt-2 text-2xl font-extrabold ${
                  myBalance.net > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : myBalance.net < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-foreground'
                }`}
              >
                {myBalance.net > 0
                  ? `+${fmt(myBalance.net)}`
                  : myBalance.net < 0
                    ? `-${fmt(-myBalance.net)}`
                    : fmt(0)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {myBalance.net > 0
                  ? 'You are owed overall'
                  : myBalance.net < 0
                    ? 'You owe overall'
                    : 'All settled up'}
                {' · '}Paid {fmt(myBalance.paid)} / Share {fmt(myBalance.consumed)}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Select a member</p>
          )}
        </Card>

        {/* Total Group Spend */}
        <Card className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Total Group Spend</span>
            <Receipt className="h-4 w-4 text-teal-500" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-foreground">
            {fmt(balanceSheet.total)}
          </div>
          {budgetMinor && budgetPct !== null ? (
            <div className="mt-2">
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>{budgetPct}% of budget</span>
                <span>{fmt(budgetMinor)}</span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                <div
                  className={`h-full rounded-full ${
                    balanceSheet.total > budgetMinor ? 'bg-red-500' : 'bg-teal-500'
                  }`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Across {bundle.expenses.length} recorded expenses
            </p>
          )}
        </Card>

        {/* Quick Actions / Settlement Status */}
        <Card className="flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Settlement Transfers</span>
              <BarChart3 className="h-4 w-4 text-orange-500" />
            </div>
            <div className="mt-2 text-2xl font-extrabold text-foreground">
              {report.settlement.length}{' '}
              <span className="text-sm font-medium text-muted-foreground">
                {report.settlement.length === 1 ? 'payment' : 'payments'}
              </span>
            </div>
            {report.naiveTransferCount > report.settlement.length && (
              <p className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-400">
                Simplified from {report.naiveTransferCount} pairwise debts
              </p>
            )}
          </div>

          <div className="mt-3 flex gap-2">
            {!isClosed ? (
              <Link href={`${base}/expenses?add=1`} className="flex-1">
                <Button size="sm" className="w-full">
                  <Plus className="h-3.5 w-3.5" /> Add Expense
                </Button>
              </Link>
            ) : (
              <Link href={`${base}/report`} className="flex-1">
                <Button size="sm" variant="secondary" className="w-full">
                  View Final Report <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            )}
            <Link href={`${base}/balances`}>
              <Button size="sm" variant="outline">
                Settle Up
              </Button>
            </Link>
          </div>
        </Card>
      </div>

      {/* Multi-Stop Route Strip */}
      <Card className="p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-sm font-bold text-foreground">
              Trip Route ({bundle.stops.length} Stops)
            </h2>
          </div>
          <Link
            href={`${base}/route`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {isClosed ? 'View Route & Map' : 'Edit Stops & Modes'} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {bundle.stops.map((stop, idx) => (
            <div key={stop.id} className="flex items-center gap-2">
              {idx > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {stop.leg_mode ? TRAVEL_MODE_META[stop.leg_mode].shortLabel : 'Leg'} →
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-[10px] text-white">
                  {idx + 1}
                </span>
                {stop.name}
              </span>
            </div>
          ))}
        </div>
      </Card>

      {/* Members & Activity Split Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Members & Participation Windows */}
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <h2 className="text-sm font-bold text-foreground">
                Group Members ({bundle.members.length})
              </h2>
            </div>
            <Link
              href={`${base}/settings`}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Manage Members →
            </Link>
          </div>

          <div className="mt-3 divide-y divide-border">
            {bundle.members.map((m) => {
              const joinDate = localDateOf(m.joined_at, engineCtx.timeZone);
              const joinDay = Math.max(1, tripDayNumber(joinDate, engineCtx));
              const leftDate = m.left_at ? localDateOf(m.left_at, engineCtx.timeZone) : null;
              const leftDay = leftDate ? tripDayNumber(leftDate, engineCtx) : null;
              const bal = balanceSheet.balances.find((b) => b.memberId === m.id);
              const isOnline = onlineMemberIds.has(m.id);

              return (
                <div key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={m.display_name}
                      color={m.color}
                      avatarUrl={m.avatar_url}
                      size="sm"
                      online={isOnline}
                      inactive={Boolean(m.left_at)}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">
                          {m.display_name}
                        </span>
                        {m.is_me && <Badge tone="indigo">You</Badge>}
                        {m.role === 'admin' && <Badge tone="teal">Admin</Badge>}
                        {isOnline && <Badge tone="green">Online</Badge>}
                        {m.left_at && <Badge tone="amber">Left Day {leftDay}</Badge>}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Joined Day {joinDay} ({joinDate})
                        {!m.is_claimed && ' · Unclaimed invite spot'}
                      </div>
                      {m.upi_id && (
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-foreground/85">
                          <span className="font-mono">UPI: {m.upi_id}</span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard
                                .writeText(m.upi_id!)
                                .then(() => toast.success(`Copied ${m.display_name}’s UPI ID!`))
                                .catch(() => toast.error('Could not copy UPI ID'));
                            }}
                            className="inline-flex items-center gap-0.5 rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 hover:bg-indigo-500/15 dark:text-indigo-400 cursor-pointer"
                          >
                            <Copy className="h-2.5 w-2.5" /> Copy
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {bal && (
                    <div
                      className={`text-xs font-bold shrink-0 ${
                        bal.net > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : bal.net < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {bal.net > 0
                        ? `+${fmt(bal.net)}`
                        : bal.net < 0
                          ? `-${fmt(-bal.net)}`
                          : 'Settled'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {/* Live Activity Feed */}
        <Card className="p-5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-sm font-bold text-foreground">Live Collaboration Feed</h2>
          </div>

          {bundle.activity.length === 0 ? (
            <p className="mt-4 text-xs text-muted-foreground">
              Changes to stops, travel modes, expenses, and members will appear here live.
            </p>
          ) : (
            <ul className="mt-3 max-h-64 space-y-2.5 overflow-y-auto pr-1">
              {bundle.activity.slice(0, 15).map((a) => {
                const actorName =
                  (a.actor_member_id && memberNames.get(a.actor_member_id)) || 'Trip Member';
                return (
                  <li key={a.id} className="flex items-start justify-between gap-3 text-xs">
                    <span className="text-foreground">
                      {describeActivity(a.verb, actorName, a.details ?? {}, fmt)}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {new Date(a.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

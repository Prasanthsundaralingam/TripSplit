'use client';

import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  Lock,
  MessageSquareShare,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { ReportCharts } from '@/components/report/ReportCharts';
import { rpcCloseTrip, rpcReopenTrip } from '@/lib/data/rpc';
import { buildExpensesCsv, buildWhatsAppSummary } from '@/lib/export';
import { daysBetween, formatMoney } from '@/lib/settlement';
import { Avatar, Badge, Button, Card } from '@/components/ui/Primitives';

export default function TripReportPage() {
  const {
    bundle,
    me,
    isAdmin,
    isClosed,
    currency,
    engineCtx,
    balanceSheet,
    report,
    memberMap,
    memberNames,
    stopNames,
    onlineMemberIds,
    refresh,
  } = useTrip();

  const [copiedWa, setCopiedWa] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const fmt = (minor: number) => formatMoney(minor, currency);
  const routeSummary = bundle.stops.map((s) => s.name).join(' → ');

  const exportMeta = {
    tripName: bundle.trip.name,
    startDate: bundle.trip.start_date,
    endDate: bundle.trip.end_date,
    currency,
    routeSummary,
    memberNames,
    stopNames,
  };

  const handleCopyWhatsApp = async () => {
    const text = buildWhatsAppSummary(report, exportMeta);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWa(true);
      setTimeout(() => setCopiedWa(false), 2000);
      toast.success('WhatsApp settlement summary copied to clipboard!');
    } catch {
      toast.error('Could not copy automatically.');
    }
  };

  const handleOpenWhatsApp = () => {
    const text = buildWhatsAppSummary(report, exportMeta);
    window.open(
      `https://wa.me/?text=${encodeURIComponent(text)}`,
      '_blank',
      'noopener,noreferrer',
    );
  };

  const handleDownloadCsv = () => {
    const memberOrder = bundle.members.map((m) => m.id);
    const csv = buildExpensesCsv(balanceSheet.resolved, memberOrder, exportMeta);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = bundle.trip.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    a.href = url;
    a.download = `${slug || 'tripsplit'}-expenses.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Downloaded audit-ready CSV export!');
  };

  const handleToggleClose = async () => {
    setTogglingStatus(true);
    try {
      if (isClosed) {
        await rpcReopenTrip(bundle.trip.id);
        toast.success('Trip reopened.');
      } else {
        await rpcCloseTrip(bundle.trip.id);
        toast.success('Trip closed — End-of-Trip Analysis & Final Settlement locked!');
      }
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update trip status');
    } finally {
      setTogglingStatus(false);
    }
  };

  const tripDays = Math.max(1, daysBetween(engineCtx.startDate, engineCtx.endDate) + 1);
  const dailyGroupAvg = Math.round(report.total / tripDays);
  const myReportRow = me
    ? report.perMember.find((r) => r.memberId === me.id) ?? null
    : null;

  return (
    <div className="space-y-6">
      {/* Header + Close Trip / Export Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-foreground">
              End-of-Trip Analysis &amp; Final Settlement
            </h2>
            <Badge tone={isClosed ? 'green' : 'amber'}>
              {isClosed ? 'Final Closed Report' : 'Live Preview (Trip Ongoing)'}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Route: {routeSummary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleCopyWhatsApp}>
            {copiedWa ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedWa ? 'Copied Summary' : 'Copy WhatsApp Summary'}
          </Button>
          <Button size="sm" variant="outline" onClick={handleOpenWhatsApp}>
            <MessageSquareShare className="h-3.5 w-3.5" />
            WhatsApp
          </Button>
          <Button size="sm" variant="outline" onClick={handleDownloadCsv}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          {isAdmin && (
            <Button
              size="sm"
              variant={isClosed ? 'ghost' : 'primary'}
              loading={togglingStatus}
              onClick={handleToggleClose}
            >
              {isClosed ? (
                <>
                  <Unlock className="h-3.5 w-3.5" /> Reopen Trip
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" /> Close Trip &amp; Settle
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Top Stat Summary (PS 4.5.1) */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <div className="text-xs font-medium text-muted-foreground">Total Trip Cost</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-foreground">
            {fmt(report.total)}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {bundle.expenses.length} expenses across {bundle.stops.length} stops
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium text-muted-foreground">
            Daily Group Spend ({tripDays} {tripDays === 1 ? 'Day' : 'Days'})
          </div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-foreground">
            {fmt(dailyGroupAvg)}
            <span className="text-xs font-normal text-muted-foreground"> / day</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {myReportRow && me
              ? `${me.display_name}’s personal share: ${fmt(myReportRow.consumed)}`
              : 'Exact per-person shares (adjusted for join/leave dates) below'}
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium text-muted-foreground">
            Minimized Settlement Transactions
          </div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-indigo-600 dark:text-indigo-400">
            {report.settlement.length}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {report.naiveTransferCount > report.settlement.length
              ? `Reduced from ${report.naiveTransferCount} unsimplified debts`
              : 'Minimum possible transfers'}
          </div>
        </Card>
      </div>

      {/* Interactive Recharts Visualizations (PS 4.5.2, 4.5.3, 4.5.4) */}
      <ReportCharts report={report} currency={currency} memberNames={memberNames} />

      {/* Paid vs. Consumed Table (PS 4.5.1 & 4.5.4) */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 py-3.5">
          <h3 className="text-sm font-bold text-foreground">
            Per-Person Spend &amp; Consumption Summary
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Member</th>
                <th className="px-4 py-2.5 text-right font-semibold">Paid Out</th>
                <th className="px-4 py-2.5 text-right font-semibold">Consumed Share</th>
                <th className="px-5 py-2.5 text-right font-semibold">Final Net Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {report.perMember.map((row) => {
                const m = memberMap.get(row.memberId);
                return (
                  <tr key={row.memberId}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <Avatar
                          name={m?.display_name ?? row.memberId}
                          color={m?.color}
                          avatarUrl={m?.avatar_url}
                          online={m ? onlineMemberIds.has(m.id) : false}
                          size="xs"
                        />
                        <div>
                          <span className="font-semibold text-foreground">
                            {m?.display_name ?? row.memberId}
                          </span>
                          {m?.upi_id && (
                            <div className="font-mono text-[11px] text-muted-foreground">
                              UPI: {m.upi_id}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{fmt(row.paid)}</td>
                    <td className="px-4 py-3 text-right font-mono">{fmt(row.consumed)}</td>
                    <td
                      className={`px-5 py-3 text-right font-mono font-bold ${
                        row.net > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : row.net < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {row.net > 0
                        ? `+${fmt(row.net)}`
                        : row.net < 0
                          ? `-${fmt(-row.net)}`
                          : fmt(0)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Final Minimized Settlement Plan (PS 4.5.5) */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-foreground">
              Final Settlement Plan (Who Pays Whom)
            </h3>
            <p className="text-xs text-muted-foreground">
              Exact minimum number of transactions required so everyone reaches ₹0.00 net balance.
            </p>
          </div>
          {report.naiveTransferCount > report.settlement.length && (
            <Badge tone="green">
              Saved {report.naiveTransferCount - report.settlement.length} extra transfers
            </Badge>
          )}
        </div>

        {report.settlement.length === 0 ? (
          <div className="mt-4 rounded-xl bg-emerald-500/10 p-4 text-center text-sm font-semibold text-emerald-800 dark:text-emerald-300">
            All members are completely settled up!
          </div>
        ) : (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {report.settlement.map((t) => {
              const fromM = memberMap.get(t.from);
              const toM = memberMap.get(t.to);
              return (
                <div
                  key={`${t.from}->${t.to}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-indigo-500/25 bg-indigo-500/[0.05] p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Avatar
                        name={fromM?.display_name ?? t.from}
                        color={fromM?.color}
                        avatarUrl={fromM?.avatar_url}
                        online={fromM ? onlineMemberIds.has(fromM.id) : false}
                        size="sm"
                      />
                      <span className="font-bold text-foreground">
                        {fromM?.display_name ?? t.from}
                      </span>
                      <ArrowRight className="h-4 w-4 text-muted-foreground" />
                      <Avatar
                        name={toM?.display_name ?? t.to}
                        color={toM?.color}
                        avatarUrl={toM?.avatar_url}
                        online={toM ? onlineMemberIds.has(toM.id) : false}
                        size="sm"
                      />
                      <span className="font-bold text-foreground">
                        {toM?.display_name ?? t.to}
                      </span>
                    </div>
                    {toM?.upi_id && (
                      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span>
                          UPI: <strong className="font-mono text-foreground">{toM.upi_id}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(toM.upi_id!)
                              .then(() => toast.success(`Copied ${toM.display_name}’s UPI ID!`))
                              .catch(() => toast.error('Could not copy UPI ID'));
                          }}
                          className="inline-flex items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 hover:bg-surface-muted dark:text-indigo-400 cursor-pointer"
                        >
                          <Copy className="h-2.5 w-2.5" /> Copy UPI
                        </button>
                      </div>
                    )}
                  </div>
                  <span className="font-mono text-base font-extrabold text-indigo-600 dark:text-indigo-400">
                    {fmt(t.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

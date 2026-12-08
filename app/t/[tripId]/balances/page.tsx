'use client';

import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  History,
  QrCode,
  SlidersHorizontal,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { Modal } from '@/components/ui/Modal';
import { Avatar, Badge, Button, Card } from '@/components/ui/Primitives';
import { rpcDeletePayment, rpcRecordPayment } from '@/lib/data/rpc';
import { buildUpiLink } from '@/lib/export';
import {
  addDays,
  computeBalances,
  countNaiveTransfers,
  daysBetween,
  formatMoney,
  memberLedger,
  simplifyDebts,
  type Transfer,
} from '@/lib/settlement';

export default function TripBalancesPage() {
  const {
    bundle,
    isClosed,
    currency,
    engineCtx,
    engineExpenses,
    enginePayments,
    memberMap,
    memberNames,
    onlineMemberIds,
    refresh,
  } = useTrip();

  const fmt = (minor: number) => formatMoney(minor, currency);

  // Build trip day list for the "Balance at any point in the trip" slider (PS 4.4)
  const dayDates = useMemo(() => {
    const allDates = [
      engineCtx.startDate,
      engineCtx.endDate,
      ...engineExpenses.map((e) => e.occurredOn),
      ...enginePayments.map((p) => p.paidOn),
    ].sort();
    const first = allDates[0];
    const last = allDates[allDates.length - 1];
    const span = Math.min(Math.max(0, daysBetween(first, last)), 120);
    return Array.from({ length: span + 1 }, (_, i) => addDays(first, i));
  }, [engineCtx.startDate, engineCtx.endDate, engineExpenses, enginePayments]);

  const [sliderIdx, setSliderIdx] = useState<number | null>(null); // null = All / Latest
  const activeAsOf = sliderIdx !== null && dayDates[sliderIdx] ? dayDates[sliderIdx] : undefined;

  const activeSheet = useMemo(
    () =>
      computeBalances(
        engineCtx,
        engineExpenses,
        enginePayments,
        activeAsOf ? { asOf: activeAsOf } : undefined,
      ),
    [engineCtx, engineExpenses, enginePayments, activeAsOf],
  );

  const activeTransfers = useMemo(
    () =>
      simplifyDebts(
        activeSheet.balances.map((b) => ({ memberId: b.memberId, net: b.net })),
      ),
    [activeSheet.balances],
  );

  const naiveCount = useMemo(
    () => countNaiveTransfers(activeSheet.resolved),
    [activeSheet.resolved],
  );

  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  const [payingKey, setPayingKey] = useState<string | null>(null);
  const [upiModalTransfer, setUpiModalTransfer] = useState<Transfer | null>(null);

  const activeUpiLink = useMemo(() => {
    if (!upiModalTransfer) return null;
    const payee = memberMap.get(upiModalTransfer.to);
    return buildUpiLink({
      payeeUpiId: payee?.upi_id,
      payeeName: payee?.display_name ?? 'Trip Member',
      amount: upiModalTransfer.amount,
      currency,
      tripName: bundle.trip.name,
    });
  }, [upiModalTransfer, memberMap, currency, bundle.trip.name]);

  const { data: upiQrUrl } = useQuery({
    queryKey: ['upi-qr', activeUpiLink ?? ''],
    enabled: Boolean(activeUpiLink),
    queryFn: () => QRCode.toDataURL(activeUpiLink!, { width: 210, margin: 1 }),
  });

  const handleMarkPaid = async (t: Transfer) => {
    const key = `${t.from}->${t.to}`;
    setPayingKey(key);
    try {
      await rpcRecordPayment({
        tripId: bundle.trip.id,
        payment: {
          from_member: t.from,
          to_member: t.to,
          amount_minor: t.amount,
          method: 'upi',
          note: 'Settled via TripSplit',
        },
      });
      await refresh();
      toast.success(
        `Recorded payment: ${memberNames.get(t.from)} paid ${memberNames.get(t.to)} ${fmt(t.amount)}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not record payment');
    } finally {
      setPayingKey(null);
    }
  };

  const handleDeletePayment = async (paymentId: string) => {
    try {
      await rpcDeletePayment(paymentId);
      await refresh();
      toast.success('Removed recorded payment');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete payment');
    }
  };

  const maxAbsNet = Math.max(1, ...activeSheet.balances.map((b) => Math.abs(b.net)));

  return (
    <div className="space-y-6">
      {/* Header + Point-in-Time As-Of Slider (PS 4.4) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">Live Running Balances &amp; Settle Up</h2>
          <p className="text-xs text-muted-foreground">
            Payer&apos;s own share is never owed to themselves. Tap any member to audit every rupee.
          </p>
        </div>
        {activeAsOf && (
          <Badge tone="indigo">
            Viewing Snapshot As Of {activeAsOf}
          </Badge>
        )}
      </div>

      {dayDates.length > 1 && (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-600" />
              <span>Balance Timeline — Inspect Running Balances at Any Point in the Trip</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-muted-foreground">
                {activeAsOf
                  ? `Day ${sliderIdx! + 1} (${activeAsOf}) · Spend ${fmt(activeSheet.total)}`
                  : `Latest (All Days) · Spend ${fmt(activeSheet.total)}`}
              </span>
              {sliderIdx !== null && (
                <button
                  type="button"
                  onClick={() => setSliderIdx(null)}
                  className="font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  Reset to Latest
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            aria-label="Trip day balance snapshot slider"
            min={0}
            max={dayDates.length - 1}
            value={sliderIdx ?? dayDates.length - 1}
            onChange={(e) => {
              const idx = Number(e.target.value);
              setSliderIdx(idx === dayDates.length - 1 ? null : idx);
            }}
            className="mt-2.5 w-full accent-indigo-600 cursor-pointer"
          />
          <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
            <span>Day 1 ({dayDates[0]})</span>
            <span>Latest ({dayDates[dayDates.length - 1]})</span>
          </div>
        </Card>
      )}

      {/* Per-Member Net Balance Cards + Expandable Line-by-Line Audit */}
      <div className="space-y-3">
        {activeSheet.balances.map((b) => {
          const m = memberMap.get(b.memberId);
          if (!m) return null;
          const isOpen = expandedMemberId === m.id;
          const barPct = Math.round((Math.abs(b.net) / maxAbsNet) * 100);
          const lines = isOpen ? memberLedger(m.id, activeSheet) : [];

          return (
            <Card key={m.id} className="overflow-hidden">
              <button
                type="button"
                onClick={() => setExpandedMemberId(isOpen ? null : m.id)}
                className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-surface-muted/40 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    name={m.display_name}
                    color={m.color}
                    avatarUrl={m.avatar_url}
                    online={onlineMemberIds.has(m.id)}
                    inactive={Boolean(m.left_at)}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-foreground">{m.display_name}</span>
                      {m.is_me && <Badge tone="indigo">You</Badge>}
                      {m.role === 'admin' && <Badge tone="teal">Admin</Badge>}
                      {m.left_at && <Badge tone="amber">Inactive / Left Early</Badge>}
                      {m.upi_id && (
                        <span className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                          UPI: {m.upi_id}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Paid {fmt(b.paid)} · Consumed Share {fmt(b.consumed)}
                      {(b.sent > 0 || b.received > 0) &&
                        ` · Transfers ${b.sent > 0 ? `+${fmt(b.sent)}` : ''}${b.received > 0 ? ` -${fmt(b.received)}` : ''}`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div
                      className={`font-mono text-base font-extrabold ${
                        b.net > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : b.net < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {b.net > 0 ? `+${fmt(b.net)}` : b.net < 0 ? `-${fmt(-b.net)}` : fmt(0)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {b.net > 0 ? 'is owed' : b.net < 0 ? 'owes' : 'settled'}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
              </button>

              {/* Visual Balance Bar */}
              {b.net !== 0 && (
                <div className="h-1 w-full bg-surface-muted">
                  <div
                    className={`h-full ${b.net > 0 ? 'bg-emerald-500' : 'bg-red-500'}`}
                    style={{ width: `${barPct}%` }}
                  />
                </div>
              )}

              {/* "Why this amount?" Per-Expense Ledger */}
              {isOpen && (
                <div className="border-t border-border bg-surface-muted/40 px-4 py-3 text-xs">
                  <div className="mb-2 font-semibold text-foreground">
                    Why {m.display_name}’s balance is{' '}
                    {b.net >= 0 ? `+${fmt(b.net)}` : `-${fmt(-b.net)}`}:
                  </div>
                  {lines.length === 0 ? (
                    <p className="text-muted-foreground">No expenses affecting {m.display_name}.</p>
                  ) : (
                    <div className="divide-y divide-border/70">
                      {lines.map((l) => (
                        <div
                          key={l.expenseId}
                          className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                        >
                          <div>
                            <span className="font-medium text-foreground">{l.title}</span>
                            <span className="ml-2 text-muted-foreground">({l.occurredOn})</span>
                            {l.excludedReason && (
                              <span className="ml-2 text-amber-700 dark:text-amber-300">
                                · Excluded (
                                {l.excludedReason === 'not_yet_joined'
                                  ? 'joined later'
                                  : 'left earlier'}
                                )
                              </span>
                            )}
                            {l.overridden && (
                              <span className="ml-2 text-red-600">· Admin override</span>
                            )}
                          </div>
                          <div className="font-mono text-muted-foreground">
                            paid {fmt(l.paid)} − share {fmt(l.share)} ={' '}
                            <strong
                              className={
                                l.effect > 0
                                  ? 'text-emerald-600'
                                  : l.effect < 0
                                    ? 'text-red-600'
                                    : 'text-foreground'
                              }
                            >
                              {l.effect > 0
                                ? `+${fmt(l.effect)}`
                                : l.effect < 0
                                  ? `-${fmt(-l.effect)}`
                                  : fmt(0)}
                            </strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Minimized Debt-Simplified Settlement Plan */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h3 className="text-base font-bold text-foreground">
              Minimized Settlement Plan
            </h3>
          </div>
          {naiveCount > activeTransfers.length && (
            <Badge tone="green">
              Debt Simplified: {naiveCount} → {activeTransfers.length} payments
            </Badge>
          )}
        </div>

        {activeTransfers.length === 0 ? (
          <div className="mt-4 rounded-xl bg-emerald-500/10 p-4 text-center text-sm font-semibold text-emerald-800 dark:text-emerald-300">
            Everyone is completely settled up! Zero transfers needed.
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            {activeTransfers.map((t) => {
              const fromM = memberMap.get(t.from);
              const toM = memberMap.get(t.to);
              const key = `${t.from}->${t.to}`;
              const canUpi =
                currency.code === 'INR' && Boolean(toM?.upi_id);

              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 p-3.5"
                >
                  <div className="flex items-center gap-2.5">
                    <Avatar
                      name={fromM?.display_name ?? t.from}
                      color={fromM?.color}
                      avatarUrl={fromM?.avatar_url}
                      online={fromM ? onlineMemberIds.has(fromM.id) : false}
                      size="sm"
                    />
                    <div className="text-sm">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-foreground">
                          {fromM?.display_name ?? t.from}
                        </strong>
                        <ArrowRight className="inline h-3.5 w-3.5 text-muted-foreground" />
                        <Avatar
                          name={toM?.display_name ?? t.to}
                          color={toM?.color}
                          avatarUrl={toM?.avatar_url}
                          online={toM ? onlineMemberIds.has(toM.id) : false}
                          size="xs"
                        />
                        <strong className="text-foreground">{toM?.display_name ?? t.to}</strong>
                      </div>
                      <div className="font-mono text-base font-extrabold text-indigo-600 dark:text-indigo-400">
                        {fmt(t.amount)}
                      </div>
                      {toM?.upi_id ? (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>
                            Payee UPI:{' '}
                            <strong className="font-mono text-foreground">{toM.upi_id}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard
                                .writeText(toM.upi_id!)
                                .then(() => toast.success(`Copied ${toM.display_name}’s UPI ID!`))
                                .catch(() => toast.error('Could not copy UPI ID'));
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-indigo-600 hover:bg-surface-muted dark:text-indigo-400 cursor-pointer"
                          >
                            <Copy className="h-3 w-3" /> Copy UPI
                          </button>
                        </div>
                      ) : (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {toM?.display_name ?? 'Payee'} hasn&apos;t added a UPI ID yet
                        </div>
                      )}
                    </div>
                  </div>

                  {!activeAsOf && !isClosed && (
                    <div className="flex items-center gap-2">
                      {canUpi && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setUpiModalTransfer(t)}
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          UPI / QR
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={payingKey === key}
                        onClick={() => handleMarkPaid(t)}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Mark Paid
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Recorded Settle-Up Payments */}
      {bundle.payments.length > 0 && (
        <Card className="p-5">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-teal-600" />
            <h3 className="text-sm font-bold text-foreground">
              Recorded Settle-Up Payments ({bundle.payments.length})
            </h3>
          </div>
          <div className="mt-3 divide-y divide-border text-xs">
            {bundle.payments.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 py-2">
                <div>
                  <strong>{memberNames.get(p.from_member)}</strong> paid{' '}
                  <strong>{memberNames.get(p.to_member)}</strong>{' '}
                  <span className="font-mono font-bold">{fmt(Number(p.amount_minor))}</span>
                  <span className="ml-2 text-muted-foreground">
                    ({p.paid_on} · {p.method.toUpperCase()})
                  </span>
                </div>
                {!isClosed && (
                  <button
                    type="button"
                    onClick={() => handleDeletePayment(p.id)}
                    aria-label="Remove recorded payment"
                    className="rounded-lg p-1 text-muted-foreground hover:bg-red-500/10 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* UPI QR & Deep-Link Modal */}
      <Modal
        open={Boolean(upiModalTransfer)}
        onClose={() => setUpiModalTransfer(null)}
        title="Pay via UPI"
        subtitle="Scan with GPay, PhonePe, Paytm, or BHIM — exact rupee & paisa pre-filled."
      >
        {upiModalTransfer && (
          <div className="flex flex-col items-center space-y-4 text-center">
            {upiQrUrl && (
              <div className="rounded-2xl border border-border bg-white p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={upiQrUrl} alt="UPI payment QR" className="h-44 w-44" />
              </div>
            )}
            <div className="text-sm">
              <div>
                Paying <strong>{memberNames.get(upiModalTransfer.to)}</strong> (
                <span className="font-mono">{memberMap.get(upiModalTransfer.to)?.upi_id}</span>)
              </div>
              <div className="mt-1 font-mono text-2xl font-extrabold text-indigo-600">
                {fmt(upiModalTransfer.amount)}
              </div>
            </div>
            {activeUpiLink && (
              <a
                href={activeUpiLink}
                className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Open UPI App on Phone
              </a>
            )}
            <Button
              variant="secondary"
              className="w-full"
              onClick={async () => {
                const t = upiModalTransfer;
                setUpiModalTransfer(null);
                await handleMarkPaid(t);
              }}
            >
              <Check className="h-4 w-4" /> I&apos;ve Paid — Record Settlement
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Info, Lock, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { ConflictModal } from '@/components/expenses/ConflictModal';
import { Avatar, Badge, Button } from '@/components/ui/Primitives';
import { useTrip } from '@/components/trip/TripContext';
import { AppError, rpcSaveExpense } from '@/lib/data/rpc';
import type { ExpenseRecord } from '@/lib/data/types';
import {
  eligibilityOf,
  EXPENSE_CATEGORIES,
  formatMoney,
  parseMoney,
  PERCENT_SCALE,
  resolveExpense,
  SPLIT_TYPES,
  toMajorString,
  tripDayNumber,
  validateExpense,
  type ExpenseCategory,
  type ExpenseInput,
  type SplitEntryInput,
  type SplitScope,
  type SplitType,
} from '@/lib/settlement';
import { isoToZonedDateTime, zonedDateTimeToIso } from '@/lib/timezone';
import { CATEGORY_META, newUuid } from '@/lib/utils';

interface ExpenseModalProps {
  open: boolean;
  onClose: () => void;
  editingExpense: ExpenseRecord | null;
}

export function ExpenseModal(props: ExpenseModalProps) {
  if (!props.open) return null;
  const formKey = props.editingExpense
    ? `edit-${props.editingExpense.id}-${props.editingExpense.version}`
    : 'new-expense';
  return <ExpenseModalInner key={formKey} {...props} />;
}

function ExpenseModalInner({
  open,
  onClose,
  editingExpense,
}: ExpenseModalProps) {
  const { bundle, me, isAdmin, currency, engineCtx, refresh, setEditingLabel } = useTrip();

  const [initialTiming] = useState(() => {
    if (editingExpense) {
      if (editingExpense.occurred_at) {
        const z = isoToZonedDateTime(editingExpense.occurred_at, engineCtx.timeZone);
        return {
          date: editingExpense.occurred_on,
          time: z.time,
          allDay: false,
          exitedFallback: false,
        };
      }
      return {
        date: editingExpense.occurred_on,
        time: '12:00',
        allDay: true,
        exitedFallback: false,
      };
    }

    // Smart default when an early-leaver logs a forgotten expense from their active window
    if (me?.left_at) {
      const leftMs = Date.parse(me.left_at);
      const joinMs = Date.parse(me.joined_at);
      const targetMs = Number.isFinite(leftMs)
        ? Math.max(Number.isFinite(joinMs) ? joinMs : leftMs - 3_600_000, leftMs - 3_600_000)
        : Date.now();
      const z = isoToZonedDateTime(new Date(targetMs).toISOString(), engineCtx.timeZone);
      const clampedDate =
        z.date < bundle.trip.start_date
          ? bundle.trip.start_date
          : z.date > bundle.trip.end_date
            ? bundle.trip.end_date
            : z.date;
      return {
        date: clampedDate,
        time: z.time,
        allDay: false,
        exitedFallback: true,
      };
    }

    const nowZ = isoToZonedDateTime(new Date().toISOString(), engineCtx.timeZone);
    const clampedDate =
      nowZ.date < bundle.trip.start_date
        ? bundle.trip.start_date
        : nowZ.date > bundle.trip.end_date
          ? bundle.trip.end_date
          : nowZ.date;
    return {
      date: clampedDate,
      time: nowZ.time,
      allDay: false,
      exitedFallback: false,
    };
  });

  useEffect(() => {
    setEditingLabel(
      editingExpense ? `editing "${editingExpense.title}"` : 'adding an expense',
    );
    return () => setEditingLabel(null);
  }, [editingExpense, setEditingLabel]);

  const [clientId] = useState(() => editingExpense?.id ?? newUuid());
  const [title, setTitle] = useState(() => editingExpense?.title ?? '');
  const [amountText, setAmountText] = useState(() =>
    editingExpense ? toMajorString(Number(editingExpense.amount_minor), currency) : '',
  );
  const [category, setCategory] = useState<ExpenseCategory>(
    () => editingExpense?.category ?? 'food',
  );
  const [occurredOn, setOccurredOn] = useState(() => initialTiming.date);
  const [occurredTime, setOccurredTime] = useState(() => initialTiming.time);
  const [allDay, setAllDay] = useState(() => initialTiming.allDay);
  const [paidBy, setPaidBy] = useState(
    () => editingExpense?.paid_by ?? me?.id ?? bundle.members[0]?.id ?? '',
  );
  const [isFixed, setIsFixed] = useState(() => Boolean(editingExpense?.is_fixed));
  const [stopId, setStopId] = useState(() => editingExpense?.stop_id ?? '');
  const [notes, setNotes] = useState(() => editingExpense?.notes ?? '');

  const [splitType, setSplitType] = useState<SplitType>(
    () => editingExpense?.split_type ?? 'equal',
  );
  const [scope, setScope] = useState<SplitScope>(
    () => editingExpense?.split_scope ?? 'everyone',
  );

  const effectiveOccurredAt = useMemo(
    () =>
      allDay
        ? null
        : zonedDateTimeToIso(occurredOn, occurredTime || '12:00', engineCtx.timeZone),
    [allDay, occurredOn, occurredTime, engineCtx.timeZone],
  );

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() => {
    const sel: Record<string, boolean> = {};
    if (editingExpense) {
      for (const sp of editingExpense.splits) sel[sp.member_id] = true;
    } else {
      const initAt = initialTiming.allDay
        ? null
        : zonedDateTimeToIso(initialTiming.date, initialTiming.time, engineCtx.timeZone);
      for (const m of bundle.members) {
        const elig = eligibilityOf(
          {
            id: m.id,
            name: m.display_name,
            joinedAt: m.joined_at,
            leftAt: m.left_at,
            order: m.join_order,
          },
          { occurredOn: initialTiming.date, occurredAt: initAt },
          engineCtx.timeZone,
        );
        sel[m.id] = elig === 'eligible';
      }
    }
    return sel;
  });

  const [overrides, setOverrides] = useState<Record<string, boolean>>(() => {
    const ov: Record<string, boolean> = {};
    if (editingExpense) {
      for (const sp of editingExpense.splits) {
        if (sp.include_override) ov[sp.member_id] = true;
      }
    }
    return ov;
  });

  const [rawValues, setRawValues] = useState<Record<string, string>>(() => {
    const vals: Record<string, string> = {};
    if (editingExpense) {
      for (const sp of editingExpense.splits) {
        if (sp.value !== null && sp.value !== undefined) {
          if (editingExpense.split_type === 'exact') {
            vals[sp.member_id] = toMajorString(Number(sp.value), currency);
          } else if (editingExpense.split_type === 'percent') {
            vals[sp.member_id] = String(Number(sp.value) / 100);
          } else {
            vals[sp.member_id] = String(sp.value);
          }
        }
      }
    } else {
      for (const m of bundle.members) vals[m.id] = '1';
    }
    return vals;
  });

  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflictRow, setConflictRow] = useState<ExpenseRecord | null>(null);

  const reconcileSelectionForTiming = (
    nextDate: string,
    nextTime: string,
    nextAllDay: boolean,
  ) => {
    const nextAt = nextAllDay
      ? null
      : zonedDateTimeToIso(nextDate, nextTime || '12:00', engineCtx.timeZone);
    setSelectedIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const m of bundle.members) {
        const elig = eligibilityOf(
          {
            id: m.id,
            name: m.display_name,
            joinedAt: m.joined_at,
            leftAt: m.left_at,
            order: m.join_order,
          },
          { occurredOn: nextDate, occurredAt: nextAt },
          engineCtx.timeZone,
        );
        if (elig !== 'eligible') {
          next[m.id] = Boolean(overrides[m.id]);
        } else {
          next[m.id] = prev[m.id] ?? true;
        }
      }
      return next;
    });
  };

  const handleDateChange = (nextDate: string) => {
    setOccurredOn(nextDate);
    setFormError(null);
    reconcileSelectionForTiming(nextDate, occurredTime, allDay);
  };

  const handleTimeChange = (nextTime: string) => {
    setOccurredTime(nextTime);
    setFormError(null);
    reconcileSelectionForTiming(occurredOn, nextTime, allDay);
  };

  const handleAllDayChange = (nextAllDay: boolean) => {
    setAllDay(nextAllDay);
    setFormError(null);
    reconcileSelectionForTiming(occurredOn, occurredTime, nextAllDay);
  };

  const handleToggleFixed = (checked: boolean) => {
    setIsFixed(checked);
    setFormError(null);
    if (checked && scope === 'everyone') {
      setScope('selected');
    }
  };

  const dateBoundsError =
    occurredOn > bundle.trip.end_date
      ? `Expense date (${occurredOn}) cannot be after the trip end date (${bundle.trip.end_date}).`
      : !isFixed && occurredOn < bundle.trip.start_date
        ? `Expense date (${occurredOn}) is before the trip start date (${bundle.trip.start_date}). Tick "Up-Front / Fixed Booking" if paid in advance, or pick a date within the trip.`
        : null;

  const handleSplitTypeChange = (nextType: SplitType) => {
    setSplitType(nextType);
    setFormError(null);
    if (nextType !== 'equal') {
      setScope('selected');
    }
    if (nextType === 'shares') {
      const nextVals: Record<string, string> = {};
      for (const m of bundle.members) nextVals[m.id] = rawValues[m.id] || '1';
      setRawValues(nextVals);
    }
  };

  const draftOutcome = useMemo(() => {
    const parsedAmount = amountText.trim() ? parseMoney(amountText, currency) : null;
    if (!parsedAmount || !parsedAmount.ok || parsedAmount.value <= 0) {
      return {
        parsedAmount,
        expenseInput: null,
        validation: parsedAmount && !parsedAmount.ok ? parsedAmount : null,
        resolved: null,
      };
    }

    const splits: SplitEntryInput[] = [];
    if (scope === 'everyone') {
      for (const m of bundle.members) {
        if (overrides[m.id]) {
          splits.push({ memberId: m.id, value: null, includeOverride: true });
        }
      }
    } else {
      for (const m of bundle.members) {
        if (!selectedIds[m.id]) continue;
        let val: number | null = null;
        if (splitType === 'exact') {
          const p = parseMoney(rawValues[m.id] ?? '', currency);
          val = p.ok ? p.value : -1;
        } else if (splitType === 'percent') {
          const num = Number(rawValues[m.id] ?? '');
          val = Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : -1;
        } else if (splitType === 'shares') {
          const num = Number(rawValues[m.id] ?? '');
          val = Number.isInteger(num) && num > 0 ? num : -1;
        }
        splits.push({
          memberId: m.id,
          value: val,
          includeOverride: Boolean(overrides[m.id]),
        });
      }
    }

    const expenseInput: ExpenseInput = {
      id: clientId,
      title: title.trim() || 'Draft',
      amount: parsedAmount.value,
      category,
      occurredOn,
      occurredAt: effectiveOccurredAt,
      paidBy: paidBy || (bundle.members[0]?.id ?? ''),
      splitType,
      scope,
      splits,
      isFixed,
      stopId: stopId || null,
    };

    const validation = validateExpense(expenseInput, engineCtx, { actorIsAdmin: isAdmin });
    const resolved = validation.ok ? resolveExpense(expenseInput, engineCtx) : null;

    return { parsedAmount, expenseInput, validation, resolved };
  }, [
    amountText,
    currency,
    scope,
    bundle.members,
    overrides,
    selectedIds,
    splitType,
    rawValues,
    clientId,
    title,
    category,
    occurredOn,
    effectiveOccurredAt,
    paidBy,
    isFixed,
    stopId,
    engineCtx,
    isAdmin,
  ]);

  const submitWithVersion = async (expectedVersion: number | null) => {
    setFormError(null);
    if (dateBoundsError) {
      setFormError(dateBoundsError);
      toast.error(dateBoundsError);
      return;
    }
    if (!title.trim()) {
      const msg = 'Please enter a title for this expense (e.g. Dinner in Jaipur).';
      setFormError(msg);
      toast.error(msg);
      return;
    }
    if (!draftOutcome.parsedAmount || !draftOutcome.parsedAmount.ok) {
      const msg =
        draftOutcome.parsedAmount && !draftOutcome.parsedAmount.ok
          ? draftOutcome.parsedAmount.error.message
          : 'Please enter a valid expense amount.';
      setFormError(msg);
      toast.error(msg);
      return;
    }
    if (!draftOutcome.expenseInput || !draftOutcome.validation || !draftOutcome.validation.ok) {
      const msg =
        draftOutcome.validation && !draftOutcome.validation.ok
          ? draftOutcome.validation.error.message
          : 'Please check the split details.';
      setFormError(msg);
      toast.error(msg);
      return;
    }

    const exp = draftOutcome.expenseInput;
    setSaving(true);
    try {
      await rpcSaveExpense({
        tripId: bundle.trip.id,
        expectedVersion,
        expense: {
          id: exp.id,
          title: title.trim(),
          amount_minor: exp.amount,
          category: exp.category,
          occurred_on: exp.occurredOn,
          occurred_at: exp.occurredAt,
          paid_by: exp.paidBy,
          split_type: exp.splitType,
          split_scope: exp.scope,
          is_fixed: exp.isFixed,
          stop_id: exp.stopId,
          notes: notes.trim() || null,
        },
        splits: exp.splits.map((s) => ({
          member_id: s.memberId,
          value: s.value,
          include_override: s.includeOverride,
        })),
      });
      await refresh();
      setConflictRow(null);
      setEditingLabel(null);
      toast.success(editingExpense ? 'Expense updated!' : 'Expense added!');
      onClose();
    } catch (err) {
      if (err instanceof AppError && err.code === 'VERSION_CONFLICT' && err.conflictData) {
        setConflictRow(err.conflictData as ExpenseRecord);
      } else {
        const msg = err instanceof Error ? err.message : 'Could not save expense.';
        setFormError(msg);
        toast.error(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    setEditingLabel(null);
    onClose();
  };

  const toggleParticipant = (
    memberId: string,
    elig: 'eligible' | 'not_yet_joined' | 'already_left',
    memberName: string,
  ) => {
    setFormError(null);
    if (elig !== 'eligible') {
      if (!isAdmin) {
        const whenLabel = !allDay ? `${occurredOn} ${occurredTime}` : occurredOn;
        const reason =
          elig === 'not_yet_joined'
            ? `${memberName} joined after ${whenLabel}. Only a Trip Admin can explicitly override to charge them for an earlier expense.`
            : `${memberName} left before ${whenLabel}. Only a Trip Admin can explicitly override to include them.`;
        setFormError(reason);
        toast.error(reason);
        return;
      }
      const nextOv = !overrides[memberId];
      setOverrides((prev) => ({ ...prev, [memberId]: nextOv }));
      setSelectedIds((prev) => ({ ...prev, [memberId]: nextOv }));
      return;
    }

    if (scope === 'everyone') {
      const nextSel: Record<string, boolean> = {};
      for (const m of bundle.members) {
        const mElig = eligibilityOf(
          {
            id: m.id,
            name: m.display_name,
            joinedAt: m.joined_at,
            leftAt: m.left_at,
            order: m.join_order,
          },
          { occurredOn, occurredAt: effectiveOccurredAt },
          engineCtx.timeZone,
        );
        nextSel[m.id] =
          m.id === memberId ? false : mElig === 'eligible' || Boolean(overrides[m.id]);
      }
      setScope('selected');
      setSelectedIds(nextSel);
    } else {
      setSelectedIds((prev) => ({ ...prev, [memberId]: !prev[memberId] }));
    }
  };

  const sharePreviewMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of draftOutcome.resolved?.shares ?? []) {
      map.set(s.memberId, s.amount);
    }
    return map;
  }, [draftOutcome.resolved]);

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        title={editingExpense ? 'Edit Shared Expense' : 'Add Shared Expense'}
        subtitle="Integer-paise arithmetic guarantees split shares always add up to the exact total."
        maxWidthClass="max-w-xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitWithVersion(editingExpense ? editingExpense.version : null);
          }}
          className="space-y-4"
        >
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-medium text-red-800 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* Title & Amount */}
          <div className="grid gap-3 sm:grid-cols-5">
            <div className="sm:col-span-3">
              <label htmlFor="exp-title" className="mb-1 block text-xs font-medium">
                Title *
              </label>
              <input
                id="exp-title"
                type="text"
                required
                maxLength={100}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setFormError(null);
                }}
                placeholder="e.g. Dinner in Jaipur"
                className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="exp-amount" className="mb-1 block text-xs font-medium">
                Amount ({currency.code}) *
              </label>
              <input
                id="exp-amount"
                type="text"
                inputMode="decimal"
                required
                value={amountText}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  setFormError(null);
                }}
                placeholder="e.g. 2400"
                className="h-10 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm font-semibold focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Category Pills */}
          <div>
            <label className="mb-1.5 block text-xs font-medium">Category</label>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {EXPENSE_CATEGORIES.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`h-8 rounded-xl border px-2 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-border bg-surface text-foreground hover:bg-surface-muted'
                    }`}
                  >
                    {CATEGORY_META[cat].label.split(' ')[0]}
                  </button>
                );
              })}
            </div>
          </div>

          {initialTiming.exitedFallback && (
            <div className="flex items-start gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/[0.06] p-2.5 text-xs text-indigo-900 dark:text-indigo-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span>
                You exited early — we defaulted the date &amp; time to your active window so you can
                log any missed expense.
              </span>
            </div>
          )}

          {/* Date, Time (PS Late-Joiner / Early-Leaver Exact Time), Who Paid, Optional Stop */}
          <div className="space-y-2">
            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label htmlFor="exp-date" className="mb-1 block text-xs font-medium">
                  Date *
                </label>
                <input
                  id="exp-date"
                  type="date"
                  required
                  min={isFixed ? undefined : bundle.trip.start_date}
                  max={bundle.trip.end_date}
                  value={occurredOn}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-2.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="exp-time" className="text-xs font-medium">
                    Time
                  </label>
                  <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allDay}
                      onChange={(e) => handleAllDayChange(e.target.checked)}
                      className="h-3 w-3 rounded accent-indigo-600"
                    />
                    <span>All-day</span>
                  </label>
                </div>
                <input
                  id="exp-time"
                  type="time"
                  disabled={allDay}
                  value={occurredTime}
                  onChange={(e) => handleTimeChange(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-2.5 text-xs focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="exp-payer" className="mb-1 block text-xs font-medium">
                  Paid By *
                </label>
                <select
                  id="exp-payer"
                  value={paidBy}
                  onChange={(e) => setPaidBy(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  {bundle.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="exp-stop" className="mb-1 block text-xs font-medium">
                  Stop (Optional)
                </label>
                <select
                  id="exp-stop"
                  value={stopId}
                  onChange={(e) => setStopId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">Any / General</option>
                  {bundle.stops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {dateBoundsError && !formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs font-medium text-amber-900 dark:text-amber-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>{dateBoundsError}</span>
              </div>
            )}
          </div>

          {/* Up-front / Fixed Cost Toggle (PS 4.3.4) */}
          <label className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-muted/60 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={isFixed}
              onChange={(e) => handleToggleFixed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-indigo-600"
            />
            <div className="text-xs">
              <div className="font-semibold text-foreground">
                Up-Front / Fixed Booking (Hotel, Cab, Rental, Tickets)
              </div>
              <div className="text-muted-foreground">
                Locks the exact list of committed payers so future late-joiners aren&apos;t added by
                accident.
              </div>
            </div>
          </label>

          {/* Split Type Tabs */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-foreground">Split Method</label>
              {splitType === 'equal' && !isFixed && (
                <button
                  type="button"
                  onClick={() => {
                    setScope(scope === 'everyone' ? 'selected' : 'everyone');
                    setFormError(null);
                  }}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {scope === 'everyone'
                    ? 'Mode: Everyone active on date (tap to customize)'
                    : 'Reset to Everyone active on date'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {SPLIT_TYPES.map((st) => {
                const active = splitType === st;
                const label =
                  st === 'equal'
                    ? 'Equal'
                    : st === 'exact'
                      ? 'Exact (₹)'
                      : st === 'percent'
                        ? 'Percent (%)'
                        : 'Shares (1x)';
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleSplitTypeChange(st)}
                    className={`h-8 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-border bg-surface text-foreground hover:bg-surface-muted'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Participant Picker with Late-Joiner / Early-Leaver Enforcement */}
          <div className="rounded-2xl border border-border bg-surface p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <span>
                  Split Among (Day {Math.max(1, tripDayNumber(occurredOn, engineCtx))} ·{' '}
                  {occurredOn}
                  {!allDay && ` · ${occurredTime}`})
                </span>
                {!allDay && <Clock className="h-3.5 w-3.5 text-indigo-500" />}
              </span>
              {draftOutcome.resolved && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Total matches {formatMoney(draftOutcome.resolved.expense.amount, currency)}
                </span>
              )}
            </div>

            <div className="divide-y divide-border">
              {bundle.members.map((m) => {
                const elig = eligibilityOf(
                  {
                    id: m.id,
                    name: m.display_name,
                    joinedAt: m.joined_at,
                    leftAt: m.left_at,
                    order: m.join_order,
                  },
                  { occurredOn, occurredAt: effectiveOccurredAt },
                  engineCtx.timeZone,
                );

                const isOverridden = Boolean(overrides[m.id]);
                const checked =
                  scope === 'everyone'
                    ? elig === 'eligible' || isOverridden
                    : Boolean(selectedIds[m.id]);

                const joinZ = isoToZonedDateTime(m.joined_at, engineCtx.timeZone);
                const joinDay = Math.max(1, tripDayNumber(joinZ.date, engineCtx));
                const leftZ = m.left_at
                  ? isoToZonedDateTime(m.left_at, engineCtx.timeZone)
                  : null;
                const leftDay = leftZ ? tripDayNumber(leftZ.date, engineCtx) : null;
                const previewMinor = sharePreviewMap.get(m.id);

                return (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => toggleParticipant(m.id, elig, m.display_name)}
                      className="flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        readOnly
                        checked={checked}
                        className="h-4 w-4 rounded accent-indigo-600 pointer-events-none"
                      />
                      <Avatar
                        name={m.display_name}
                        color={m.color}
                        avatarUrl={m.avatar_url}
                        size="xs"
                        inactive={elig !== 'eligible' && !isOverridden}
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-foreground">
                            {m.display_name}
                          </span>
                          {m.id === paidBy && <Badge tone="indigo">Payer</Badge>}
                          {elig === 'not_yet_joined' && !isOverridden && (
                            <Badge tone="amber">
                              Joined Day {joinDay}
                              {!allDay && joinZ.prettyTime ? ` (${joinZ.prettyTime})` : ''} ·
                              Excluded
                            </Badge>
                          )}
                          {elig === 'already_left' && !isOverridden && (
                            <Badge tone="amber">
                              Left Day {leftDay}
                              {!allDay && leftZ?.prettyTime ? ` (${leftZ.prettyTime})` : ''} ·
                              Excluded
                            </Badge>
                          )}
                          {elig !== 'eligible' && isOverridden && (
                            <Badge tone="red">
                              <ShieldAlert className="h-3 w-3" /> Admin Override
                            </Badge>
                          )}
                        </div>
                        {elig !== 'eligible' && !isOverridden && (
                          <div className="text-[11px] text-muted-foreground">
                            {isAdmin ? (
                              'Tap to override & include explicitly'
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <Lock className="h-2.5 w-2.5" /> Admin required to override
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      {checked && splitType !== 'equal' && (
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`${m.display_name} ${splitType} value`}
                          value={rawValues[m.id] ?? ''}
                          onChange={(e) => {
                            setFormError(null);
                            setRawValues((prev) => ({ ...prev, [m.id]: e.target.value }));
                          }}
                          placeholder={
                            splitType === 'exact' ? '0.00' : splitType === 'percent' ? '%' : '1'
                          }
                          className="h-8 w-24 rounded-lg border border-border bg-surface-muted px-2 text-right font-mono text-xs font-semibold focus:border-indigo-500 focus:bg-surface focus:outline-none"
                        />
                      )}

                      <span
                        className={`min-w-[4.5rem] text-right font-mono text-xs font-bold ${
                          checked && previewMinor !== undefined
                            ? 'text-foreground'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {checked && previewMinor !== undefined
                          ? formatMoney(previewMinor, currency)
                          : formatMoney(0, currency)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {draftOutcome.validation && !draftOutcome.validation.ok && amountText.trim() !== '' && (
              <div className="mt-2 rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200">
                {draftOutcome.validation.error.message}
              </div>
            )}

            {splitType === 'percent' && (
              <div className="mt-1 text-right text-[11px] text-muted-foreground">
                Target: {(PERCENT_SCALE / 100).toFixed(0)}%
              </div>
            )}
          </div>

          <div>
            <label htmlFor="exp-notes" className="mb-1 block text-xs font-medium">
              Notes (Optional)
            </label>
            <input
              id="exp-notes"
              type="text"
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Bill details, booking ref..."
              className="h-9 w-full rounded-xl border border-border bg-surface px-3 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editingExpense ? 'Save Changes' : 'Add Expense'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConflictModal
        open={Boolean(conflictRow)}
        serverRow={conflictRow}
        draftSummary={
          draftOutcome.expenseInput
            ? {
                title: title.trim() || draftOutcome.expenseInput.title,
                amountMinor: draftOutcome.expenseInput.amount,
                occurredOn,
              }
            : null
        }
        currency={currency}
        overwriting={saving}
        onKeepTheirs={async () => {
          setConflictRow(null);
          await refresh();
          handleClose();
          toast.info('Loaded their latest saved version.');
        }}
        onOverwriteMine={(latestVersion) => {
          void submitWithVersion(latestVersion);
        }}
      />
    </>
  );
}

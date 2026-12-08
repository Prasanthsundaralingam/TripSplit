'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { ExpenseRecord, MemberRecord, TripBundle } from '@/lib/data/types';
import {
  eligibilityOf,
  parseMoney,
  resolveExpense,
  toMajorString,
  validateExpense,
  type CurrencySpec,
  type Eligibility,
  type ExpenseCategory,
  type ExpenseInput,
  type SplitEntryInput,
  type SplitScope,
  type SplitType,
  type TripContext as EngineTripContext,
} from '@/lib/settlement';
import { isoToZonedDateTime, zonedDateTimeToIso } from '@/lib/timezone';
import { newUuid } from '@/lib/utils';

export interface UseExpenseDraftParams {
  bundle: TripBundle;
  me: MemberRecord | null;
  isAdmin: boolean;
  currency: CurrencySpec;
  engineCtx: EngineTripContext;
  editingExpense: ExpenseRecord | null;
}

export function useExpenseDraft({
  bundle,
  me,
  isAdmin,
  currency,
  engineCtx,
  editingExpense,
}: UseExpenseDraftParams) {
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
      return { date: clampedDate, time: z.time, allDay: false, exitedFallback: true };
    }

    const nowZ = isoToZonedDateTime(new Date().toISOString(), engineCtx.timeZone);
    const clampedDate =
      nowZ.date < bundle.trip.start_date
        ? bundle.trip.start_date
        : nowZ.date > bundle.trip.end_date
          ? bundle.trip.end_date
          : nowZ.date;
    return { date: clampedDate, time: nowZ.time, allDay: false, exitedFallback: false };
  });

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
  const [formError, setFormError] = useState<string | null>(null);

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
        next[m.id] = elig !== 'eligible' ? Boolean(overrides[m.id]) : (prev[m.id] ?? true);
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

  const handleSplitTypeChange = (nextType: SplitType) => {
    setSplitType(nextType);
    setFormError(null);
    if (nextType !== 'equal') setScope('selected');
    if (nextType === 'shares') {
      const nextVals: Record<string, string> = {};
      for (const m of bundle.members) nextVals[m.id] = rawValues[m.id] || '1';
      setRawValues(nextVals);
    }
  };

  const toggleParticipant = (memberId: string, elig: Eligibility, memberName: string) => {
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

  const dateBoundsError =
    occurredOn > bundle.trip.end_date
      ? `Expense date (${occurredOn}) cannot be after the trip end date (${bundle.trip.end_date}).`
      : !isFixed && occurredOn < bundle.trip.start_date
        ? `Expense date (${occurredOn}) is before the trip start date (${bundle.trip.start_date}). Tick "Up-Front / Fixed Booking" if paid in advance, or pick a date within the trip.`
        : null;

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

  const sharePreviewMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of draftOutcome.resolved?.shares ?? []) {
      map.set(s.memberId, s.amount);
    }
    return map;
  }, [draftOutcome.resolved]);

  return {
    initialTiming,
    title,
    setTitle,
    amountText,
    setAmountText,
    category,
    setCategory,
    occurredOn,
    occurredTime,
    allDay,
    paidBy,
    setPaidBy,
    isFixed,
    stopId,
    setStopId,
    notes,
    setNotes,
    splitType,
    scope,
    setScope,
    selectedIds,
    overrides,
    rawValues,
    setRawValues,
    formError,
    setFormError,
    effectiveOccurredAt,
    dateBoundsError,
    draftOutcome,
    sharePreviewMap,
    handleDateChange,
    handleTimeChange,
    handleAllDayChange,
    handleToggleFixed,
    handleSplitTypeChange,
    toggleParticipant,
  };
}

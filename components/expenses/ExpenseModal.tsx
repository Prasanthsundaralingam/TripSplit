'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Info } from 'lucide-react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { ConflictModal } from '@/components/expenses/ConflictModal';
import { ParticipantSplitList } from '@/components/expenses/ParticipantSplitList';
import { useExpenseDraft } from '@/components/expenses/useExpenseDraft';
import { Button } from '@/components/ui/Primitives';
import { useTrip } from '@/components/trip/TripContext';
import { AppError, rpcSaveExpense } from '@/lib/data/rpc';
import type { ExpenseRecord } from '@/lib/data/types';
import { EXPENSE_CATEGORIES, SPLIT_TYPES } from '@/lib/settlement';
import { CATEGORY_META } from '@/lib/utils';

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

function ExpenseModalInner({ open, onClose, editingExpense }: ExpenseModalProps) {
  const { bundle, me, isAdmin, currency, engineCtx, refresh, setEditingLabel } = useTrip();
  const draft = useExpenseDraft({
    bundle,
    me,
    isAdmin,
    currency,
    engineCtx,
    editingExpense,
  });

  const [saving, setSaving] = useState(false);
  const [conflictRow, setConflictRow] = useState<ExpenseRecord | null>(null);

  useEffect(() => {
    setEditingLabel(
      editingExpense ? `editing "${editingExpense.title}"` : 'adding an expense',
    );
    return () => setEditingLabel(null);
  }, [editingExpense, setEditingLabel]);

  const handleClose = () => {
    setEditingLabel(null);
    onClose();
  };

  const submitWithVersion = async (expectedVersion: number | null) => {
    draft.setFormError(null);
    if (draft.dateBoundsError) {
      draft.setFormError(draft.dateBoundsError);
      toast.error(draft.dateBoundsError);
      return;
    }
    if (!draft.title.trim()) {
      const msg = 'Please enter a title for this expense (e.g. Dinner in Jaipur).';
      draft.setFormError(msg);
      toast.error(msg);
      return;
    }
    if (!draft.draftOutcome.parsedAmount || !draft.draftOutcome.parsedAmount.ok) {
      const msg =
        draft.draftOutcome.parsedAmount && !draft.draftOutcome.parsedAmount.ok
          ? draft.draftOutcome.parsedAmount.error.message
          : 'Please enter a valid expense amount.';
      draft.setFormError(msg);
      toast.error(msg);
      return;
    }
    if (
      !draft.draftOutcome.expenseInput ||
      !draft.draftOutcome.validation ||
      !draft.draftOutcome.validation.ok
    ) {
      const msg =
        draft.draftOutcome.validation && !draft.draftOutcome.validation.ok
          ? draft.draftOutcome.validation.error.message
          : 'Please check the split details.';
      draft.setFormError(msg);
      toast.error(msg);
      return;
    }

    const exp = draft.draftOutcome.expenseInput;
    setSaving(true);
    try {
      await rpcSaveExpense({
        tripId: bundle.trip.id,
        expectedVersion,
        expense: {
          id: exp.id,
          title: draft.title.trim(),
          amount_minor: exp.amount,
          category: exp.category,
          occurred_on: exp.occurredOn,
          occurred_at: exp.occurredAt,
          paid_by: exp.paidBy,
          split_type: exp.splitType,
          split_scope: exp.scope,
          is_fixed: exp.isFixed,
          stop_id: exp.stopId,
          notes: draft.notes.trim() || null,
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
        draft.setFormError(msg);
        toast.error(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const validationMessage =
    draft.draftOutcome.validation &&
    !draft.draftOutcome.validation.ok &&
    draft.amountText.trim() !== ''
      ? draft.draftOutcome.validation.error.message
      : null;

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
          {draft.formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-medium text-red-800 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{draft.formError}</span>
            </div>
          )}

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
                value={draft.title}
                onChange={(e) => {
                  draft.setTitle(e.target.value);
                  draft.setFormError(null);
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
                value={draft.amountText}
                onChange={(e) => {
                  draft.setAmountText(e.target.value);
                  draft.setFormError(null);
                }}
                placeholder="e.g. 2400"
                className="h-10 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm font-semibold focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <fieldset>
            <legend className="mb-1.5 block text-xs font-medium">Category</legend>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {EXPENSE_CATEGORIES.map((cat) => {
                const active = draft.category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={active}
                    onClick={() => draft.setCategory(cat)}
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
          </fieldset>

          {draft.initialTiming.exitedFallback && (
            <div className="flex items-start gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/[0.06] p-2.5 text-xs text-indigo-900 dark:text-indigo-200">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400"
                aria-hidden="true"
              />
              <span>
                You exited early — we defaulted the date &amp; time to your active window so you can
                log any missed expense.
              </span>
            </div>
          )}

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
                  min={draft.isFixed ? undefined : bundle.trip.start_date}
                  max={bundle.trip.end_date}
                  value={draft.occurredOn}
                  onChange={(e) => draft.handleDateChange(e.target.value)}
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
                      checked={draft.allDay}
                      onChange={(e) => draft.handleAllDayChange(e.target.checked)}
                      className="h-3 w-3 rounded accent-indigo-600"
                    />
                    <span>All-day</span>
                  </label>
                </div>
                <input
                  id="exp-time"
                  type="time"
                  disabled={draft.allDay}
                  value={draft.occurredTime}
                  onChange={(e) => draft.handleTimeChange(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-2.5 text-xs focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div>
                <label htmlFor="exp-payer" className="mb-1 block text-xs font-medium">
                  Paid By *
                </label>
                <select
                  id="exp-payer"
                  value={draft.paidBy}
                  onChange={(e) => draft.setPaidBy(e.target.value)}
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
                  value={draft.stopId}
                  onChange={(e) => draft.setStopId(e.target.value)}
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

            {draft.dateBoundsError && !draft.formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs font-medium text-amber-900 dark:text-amber-200"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <span>{draft.dateBoundsError}</span>
              </div>
            )}
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-muted/60 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.isFixed}
              onChange={(e) => draft.handleToggleFixed(e.target.checked)}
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

          <fieldset>
            <div className="mb-1.5 flex items-center justify-between">
              <legend className="text-xs font-medium text-foreground">Split Method</legend>
              {draft.splitType === 'equal' && !draft.isFixed && (
                <button
                  type="button"
                  onClick={() => {
                    draft.setScope(draft.scope === 'everyone' ? 'selected' : 'everyone');
                    draft.setFormError(null);
                  }}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {draft.scope === 'everyone'
                    ? 'Mode: Everyone active on date (tap to customize)'
                    : 'Reset to Everyone active on date'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {SPLIT_TYPES.map((st) => {
                const active = draft.splitType === st;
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
                    aria-pressed={active}
                    onClick={() => draft.handleSplitTypeChange(st)}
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
          </fieldset>

          <ParticipantSplitList
            members={bundle.members}
            engineCtx={engineCtx}
            currency={currency}
            isAdmin={isAdmin}
            occurredOn={draft.occurredOn}
            occurredTime={draft.occurredTime}
            allDay={draft.allDay}
            effectiveOccurredAt={draft.effectiveOccurredAt}
            paidBy={draft.paidBy}
            splitType={draft.splitType}
            scope={draft.scope}
            selectedIds={draft.selectedIds}
            overrides={draft.overrides}
            rawValues={draft.rawValues}
            sharePreviewMap={draft.sharePreviewMap}
            resolvedTotalAmount={
              draft.draftOutcome.resolved ? draft.draftOutcome.resolved.expense.amount : null
            }
            validationMessage={validationMessage}
            onToggleParticipant={draft.toggleParticipant}
            onChangeRawValue={(memberId, next) => {
              draft.setFormError(null);
              draft.setRawValues((prev) => ({ ...prev, [memberId]: next }));
            }}
          />

          <div>
            <label htmlFor="exp-notes" className="mb-1 block text-xs font-medium">
              Notes (Optional)
            </label>
            <input
              id="exp-notes"
              type="text"
              maxLength={500}
              value={draft.notes}
              onChange={(e) => draft.setNotes(e.target.value)}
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
          draft.draftOutcome.expenseInput
            ? {
                title: draft.title.trim() || draft.draftOutcome.expenseInput.title,
                amountMinor: draft.draftOutcome.expenseInput.amount,
                occurredOn: draft.occurredOn,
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

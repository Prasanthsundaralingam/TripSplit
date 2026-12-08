'use client';

import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Edit3,
  Pin,
  Plus,
  Receipt,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { ExpenseModal } from '@/components/expenses/ExpenseModal';
import { rpcDeleteExpense, rpcRestoreExpense } from '@/lib/data/rpc';
import type { ExpenseRecord } from '@/lib/data/types';
import {
  EXPENSE_CATEGORIES,
  formatMoney,
  tripDayNumber,
  type ExpenseCategory,
} from '@/lib/settlement';
import { isoToZonedDateTime } from '@/lib/timezone';
import { CATEGORY_META } from '@/lib/utils';
import { Badge, Button, Card, EmptyState } from '@/components/ui/Primitives';

function ExpensesContent() {
  const searchParams = useSearchParams();
  const {
    bundle,
    me,
    isAdmin,
    isClosed,
    currency,
    engineCtx,
    balanceSheet,
    memberNames,
    stopNames,
    refresh,
  } = useTrip();

  const [modalOpen, setModalOpen] = useState(
    () => searchParams.get('add') === '1' && !isClosed,
  );
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'all' | 'fixed'>('all');
  const [query, setQuery] = useState('');

  const fmt = (minor: number) => formatMoney(minor, currency);

  const recordById = useMemo(
    () => new Map(bundle.expenses.map((e) => [e.id, e])),
    [bundle.expenses],
  );

  // Reverse chronological by date while preserving engine resolved shares & exclusions
  const filteredResolved = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...balanceSheet.resolved]
      .reverse()
      .filter((r) => {
        if (categoryFilter === 'fixed' && !r.expense.isFixed) return false;
        if (
          categoryFilter !== 'all' &&
          categoryFilter !== 'fixed' &&
          r.expense.category !== categoryFilter
        ) {
          return false;
        }
        if (q) {
          const payer = (memberNames.get(r.expense.paidBy) ?? '').toLowerCase();
          const stop = r.expense.stopId ? (stopNames.get(r.expense.stopId) ?? '').toLowerCase() : '';
          if (
            !r.expense.title.toLowerCase().includes(q) &&
            !payer.includes(q) &&
            !stop.includes(q)
          ) {
            return false;
          }
        }
        return true;
      });
  }, [balanceSheet.resolved, categoryFilter, query, memberNames, stopNames]);

  // Group by occurredOn date
  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; day: number; items: typeof filteredResolved }> = [];
    for (const item of filteredResolved) {
      const date = item.expense.occurredOn;
      let g = groups.find((x) => x.date === date);
      if (!g) {
        g = { date, day: tripDayNumber(date, engineCtx), items: [] };
        groups.push(g);
      }
      g.items.push(item);
    }
    return groups;
  }, [filteredResolved, engineCtx]);

  const handleDelete = async (rec: ExpenseRecord) => {
    try {
      await rpcDeleteExpense({ expenseId: rec.id, expectedVersion: rec.version });
      await refresh();
      toast.success(`Deleted "${rec.title}"`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await rpcRestoreExpense(rec.id);
              await refresh();
              toast.success(`Restored "${rec.title}"`);
            } catch {
              toast.error('Could not restore expense');
            }
          },
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete expense');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">Shared Expenses</h2>
          <p className="text-xs text-muted-foreground">
            {bundle.expenses.length} expenses · Total {fmt(balanceSheet.total)}
          </p>
        </div>

        {!isClosed && (
          <Button
            onClick={() => {
              setEditingExpense(null);
              setModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add Expense
          </Button>
        )}
      </div>

      {/* Search & Category Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-indigo-600 text-white'
                : 'bg-surface border border-border text-foreground hover:bg-surface-muted'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setCategoryFilter('fixed')}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
              categoryFilter === 'fixed'
                ? 'bg-indigo-600 text-white'
                : 'bg-surface border border-border text-foreground hover:bg-surface-muted'
            }`}
          >
            <Pin className="h-3 w-3" /> Fixed Bookings
          </button>
          {EXPENSE_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategoryFilter(c)}
              className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                categoryFilter === c
                  ? 'bg-indigo-600 text-white'
                  : 'bg-surface border border-border text-foreground hover:bg-surface-muted'
              }`}
            >
              {CATEGORY_META[c].label}
            </button>
          ))}
        </div>

        <div className="relative sm:w-56">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, payer, stop..."
            className="h-9 w-full rounded-xl border border-border bg-surface pr-3 pl-8 text-xs focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Expense List */}
      {groupedByDate.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-6 w-6" />}
          title={bundle.expenses.length === 0 ? 'No expenses recorded yet' : 'No matching expenses'}
          description={
            bundle.expenses.length === 0
              ? 'Add hotel bookings, meals, cabs, or rentals — TripSplit handles late joiners and uneven rounding automatically.'
              : 'Try clearing your search or category filter.'
          }
          action={
            !isClosed && bundle.expenses.length === 0 ? (
              <Button
                onClick={() => {
                  setEditingExpense(null);
                  setModalOpen(true);
                }}
              >
                <Plus className="h-4 w-4" /> Add First Expense
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          {groupedByDate.map((group) => (
            <div key={group.date} className="space-y-2.5">
              <div className="flex items-center justify-between px-1 text-xs font-semibold text-muted-foreground">
                <span>
                  {group.day >= 1 ? `Day ${group.day}` : 'Pre-Trip'} · {group.date}
                </span>
                <span>
                  {fmt(group.items.reduce((s, r) => s + r.expense.amount, 0))}
                </span>
              </div>

              {group.items.map((r) => {
                const rec = recordById.get(r.expense.id);
                const catMeta = CATEGORY_META[r.expense.category];
                const payerName = memberNames.get(r.expense.paidBy) ?? 'Member';
                const stopName = r.expense.stopId ? stopNames.get(r.expense.stopId) : null;
                const canModify =
                  !isClosed &&
                  rec &&
                  (isAdmin || me?.id === rec.created_by || me?.id === rec.paid_by);

                return (
                  <Card key={r.expense.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex rounded-lg px-2 py-0.5 text-[11px] font-semibold ${catMeta.bgClass} ${catMeta.textClass}`}
                          >
                            {catMeta.label}
                          </span>
                          {r.expense.isFixed && (
                            <Badge tone="indigo">
                              <Pin className="h-3 w-3" /> Fixed Cost
                            </Badge>
                          )}
                          {stopName && <Badge tone="teal">{stopName}</Badge>}
                          <span className="text-[11px] text-muted-foreground uppercase">
                            {r.expense.splitType} split
                          </span>
                        </div>

                        <h3 className="mt-1.5 text-base font-bold text-foreground">
                          {r.expense.title}
                        </h3>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Paid by <strong className="text-foreground">{payerName}</strong>
                          {r.expense.occurredAt && (
                            <>
                              {' '}
                              ·{' '}
                              <span className="font-medium text-foreground/80">
                                {isoToZonedDateTime(r.expense.occurredAt, engineCtx.timeZone).prettyTime}
                              </span>
                            </>
                          )}{' '}
                          · Split among {r.shares.length}{' '}
                          {r.shares.length === 1 ? 'person' : 'people'}
                        </p>

                        {/* Per-person exact paise breakdown */}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {r.shares.map((s) => (
                            <span
                              key={s.memberId}
                              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-muted/70 px-2 py-0.5 text-[11px] text-foreground"
                            >
                              <span className="font-medium">
                                {memberNames.get(s.memberId) ?? s.memberId}:
                              </span>
                              <span className="font-mono font-semibold">{fmt(s.amount)}</span>
                              {s.overridden && (
                                <span title="Admin override">
                                  <ShieldAlert className="h-3 w-3 text-red-500" />
                                </span>
                              )}
                            </span>
                          ))}

                          {/* Show who was fairly auto-excluded due to join/leave window */}
                          {r.excluded.map((ex) => (
                            <span
                              key={ex.memberId}
                              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-amber-500/40 bg-amber-500/[0.06] px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-300"
                            >
                              {memberNames.get(ex.memberId) ?? ex.memberId}: ₹0 (
                              {ex.reason === 'not_yet_joined' ? 'joined later' : 'left earlier'})
                            </span>
                          ))}
                        </div>

                        {rec?.notes && (
                          <p className="mt-2 text-xs italic text-muted-foreground">{rec.notes}</p>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-2">
                        <div className="font-mono text-lg font-extrabold text-foreground">
                          {fmt(r.expense.amount)}
                        </div>
                        {canModify && rec && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingExpense(rec);
                                setModalOpen(true);
                              }}
                              aria-label={`Edit ${rec.title}`}
                              className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground cursor-pointer"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(rec)}
                              aria-label={`Delete ${rec.title}`}
                              className="rounded-lg p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          ))}
        </div>
      )}

      <ExpenseModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        editingExpense={editingExpense}
      />
    </div>
  );
}

export default function TripExpensesPage() {
  return (
    <Suspense fallback={<div className="py-8 text-center text-sm text-muted-foreground">Loading expenses...</div>}>
      <ExpensesContent />
    </Suspense>
  );
}

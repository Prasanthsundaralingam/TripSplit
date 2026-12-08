'use client';

import { AlertTriangle } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Primitives';
import { formatMoney, type CurrencySpec } from '@/lib/settlement';
import type { ExpenseRecord } from '@/lib/data/types';

export function ConflictModal({
  open,
  serverRow,
  draftSummary,
  currency,
  onKeepTheirs,
  onOverwriteMine,
  overwriting,
}: {
  open: boolean;
  serverRow: ExpenseRecord | null;
  draftSummary: { title: string; amountMinor: number; occurredOn: string } | null;
  currency: CurrencySpec;
  onKeepTheirs: () => void;
  onOverwriteMine: (latestVersion: number) => void;
  overwriting: boolean;
}) {
  if (!open || !serverRow || !draftSummary) return null;
  const fmt = (m: number) => formatMoney(m, currency);

  return (
    <Modal
      open={open}
      onClose={onKeepTheirs}
      title="Simultaneous Edit Detected"
      subtitle="Another trip member saved changes to this expense while you had it open. Choose how to resolve without losing data."
    >
      <div className="space-y-4 text-sm">
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Optimistic concurrency lock prevented a silent overwrite (Version v{serverRow.version}).
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-surface-muted p-3.5">
            <div className="text-xs font-bold text-muted-foreground">Their Latest Saved Copy</div>
            <div className="mt-1.5 font-semibold text-foreground">{serverRow.title}</div>
            <div className="mt-0.5 text-base font-extrabold text-indigo-600 dark:text-indigo-400">
              {fmt(Number(serverRow.amount_minor))}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Date: {serverRow.occurred_on} · {serverRow.split_type}
            </div>
          </div>

          <div className="rounded-xl border border-indigo-500/40 bg-indigo-500/[0.06] p-3.5">
            <div className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
              Your Unsaved Draft
            </div>
            <div className="mt-1.5 font-semibold text-foreground">{draftSummary.title}</div>
            <div className="mt-0.5 text-base font-extrabold text-indigo-600 dark:text-indigo-400">
              {fmt(draftSummary.amountMinor)}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Date: {draftSummary.occurredOn}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onKeepTheirs}>
            Keep Their Version
          </Button>
          <Button
            variant="primary"
            loading={overwriting}
            onClick={() => onOverwriteMine(serverRow.version)}
          >
            Overwrite With My Changes
          </Button>
        </div>
      </div>
    </Modal>
  );
}

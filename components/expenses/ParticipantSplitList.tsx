'use client';

import { CheckCircle2, Clock, Lock, ShieldAlert } from 'lucide-react';
import { Avatar, Badge } from '@/components/ui/Primitives';
import type { MemberRecord } from '@/lib/data/types';
import {
  eligibilityOf,
  formatMoney,
  PERCENT_SCALE,
  tripDayNumber,
  type CurrencySpec,
  type Eligibility,
  type SplitScope,
  type SplitType,
  type TripContext as EngineTripContext,
} from '@/lib/settlement';
import { isoToZonedDateTime } from '@/lib/timezone';

export interface ParticipantSplitListProps {
  members: MemberRecord[];
  engineCtx: EngineTripContext;
  currency: CurrencySpec;
  isAdmin: boolean;
  occurredOn: string;
  occurredTime: string;
  allDay: boolean;
  effectiveOccurredAt: string | null;
  paidBy: string;
  splitType: SplitType;
  scope: SplitScope;
  selectedIds: Record<string, boolean>;
  overrides: Record<string, boolean>;
  rawValues: Record<string, string>;
  sharePreviewMap: ReadonlyMap<string, number>;
  resolvedTotalAmount: number | null;
  validationMessage: string | null;
  onToggleParticipant: (memberId: string, elig: Eligibility, memberName: string) => void;
  onChangeRawValue: (memberId: string, next: string) => void;
}

export function ParticipantSplitList({
  members,
  engineCtx,
  currency,
  isAdmin,
  occurredOn,
  occurredTime,
  allDay,
  effectiveOccurredAt,
  paidBy,
  splitType,
  scope,
  selectedIds,
  overrides,
  rawValues,
  sharePreviewMap,
  resolvedTotalAmount,
  validationMessage,
  onToggleParticipant,
  onChangeRawValue,
}: ParticipantSplitListProps) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <span>
            Split Among (Day {Math.max(1, tripDayNumber(occurredOn, engineCtx))} · {occurredOn}
            {!allDay && ` · ${occurredTime}`})
          </span>
          {!allDay && <Clock className="h-3.5 w-3.5 text-indigo-500" aria-hidden="true" />}
        </span>
        {resolvedTotalAmount !== null && (
          <span
            aria-live="polite"
            className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Total matches {formatMoney(resolvedTotalAmount, currency)}
          </span>
        )}
      </div>

      <div className="divide-y divide-border">
        {members.map((m) => {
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
          const leftZ = m.left_at ? isoToZonedDateTime(m.left_at, engineCtx.timeZone) : null;
          const leftDay = leftZ ? tripDayNumber(leftZ.date, engineCtx) : null;
          const previewMinor = sharePreviewMap.get(m.id);

          return (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <button
                type="button"
                aria-pressed={checked}
                onClick={() => onToggleParticipant(m.id, elig, m.display_name)}
                className="flex items-center gap-2.5 text-left cursor-pointer"
              >
                <input
                  type="checkbox"
                  readOnly
                  tabIndex={-1}
                  aria-hidden="true"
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
                    <span className="text-sm font-medium text-foreground">{m.display_name}</span>
                    {m.id === paidBy && <Badge tone="indigo">Payer</Badge>}
                    {elig === 'not_yet_joined' && !isOverridden && (
                      <Badge tone="amber">
                        Joined Day {joinDay}
                        {!allDay && joinZ.prettyTime ? ` (${joinZ.prettyTime})` : ''} · Excluded
                      </Badge>
                    )}
                    {elig === 'already_left' && !isOverridden && (
                      <Badge tone="amber">
                        Left Day {leftDay}
                        {!allDay && leftZ?.prettyTime ? ` (${leftZ.prettyTime})` : ''} · Excluded
                      </Badge>
                    )}
                    {elig !== 'eligible' && isOverridden && (
                      <Badge tone="red">
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" /> Admin Override
                      </Badge>
                    )}
                  </div>
                  {elig !== 'eligible' && !isOverridden && (
                    <div className="text-[11px] text-muted-foreground">
                      {isAdmin ? (
                        'Tap to override & include explicitly'
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" /> Admin required to
                          override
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
                    onChange={(e) => onChangeRawValue(m.id, e.target.value)}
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

      {validationMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2 rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200"
        >
          {validationMessage}
        </div>
      )}

      {splitType === 'percent' && (
        <div className="mt-1 text-right text-[11px] text-muted-foreground">
          Target: {(PERCENT_SCALE / 100).toFixed(0)}%
        </div>
      )}
    </div>
  );
}

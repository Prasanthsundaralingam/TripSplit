import type {
  ExpenseInput,
  MemberInput,
  PaymentInput,
  TripContext,
} from '@/lib/settlement';
import type { ExpenseRecord, TripBundle } from '@/lib/data/types';
import { getCurrencySpec } from '@/lib/utils';

export function mapExpenseRecordToInput(e: ExpenseRecord): ExpenseInput {
  return {
    id: e.id,
    title: e.title,
    amount: Number(e.amount_minor),
    category: e.category,
    occurredOn: e.occurred_on,
    occurredAt: e.occurred_at,
    paidBy: e.paid_by,
    splitType: e.split_type,
    scope: e.split_scope,
    splits: (e.splits ?? []).map((s) => ({
      memberId: s.member_id,
      value: s.value === null || s.value === undefined ? null : Number(s.value),
      includeOverride: Boolean(s.include_override),
    })),
    isFixed: Boolean(e.is_fixed),
    stopId: e.stop_id,
  };
}

export function bundleToEngineInputs(bundle: TripBundle): {
  ctx: TripContext;
  expenses: ExpenseInput[];
  payments: PaymentInput[];
} {
  const members: MemberInput[] = bundle.members.map((m, idx) => ({
    id: m.id,
    name: m.display_name,
    joinedAt: m.joined_at,
    leftAt: m.left_at,
    order: typeof m.join_order === 'number' ? m.join_order : idx,
  }));

  const ctx: TripContext = {
    timeZone: bundle.trip.timezone || 'Asia/Kolkata',
    startDate: bundle.trip.start_date,
    endDate: bundle.trip.end_date,
    currency: getCurrencySpec(bundle.trip.currency, bundle.trip.currency_exponent),
    members,
  };

  const expenses: ExpenseInput[] = bundle.expenses.map(mapExpenseRecordToInput);

  const payments: PaymentInput[] = bundle.payments.map((p) => ({
    id: p.id,
    from: p.from_member,
    to: p.to_member,
    amount: Number(p.amount_minor),
    paidOn: p.paid_on,
  }));

  return { ctx, expenses, payments };
}

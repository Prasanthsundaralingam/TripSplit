import type { PostgrestError } from '@supabase/supabase-js';
import { ensureAnonSession } from '@/lib/session';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import type {
  ExpenseRecord,
  MemberRecord,
  PaymentMethod,
  PaymentRecord,
  StopRecord,
  TripBundle,
  TripPreview,
  TripRecord,
} from '@/lib/data/types';
import type { TravelMode } from '@/lib/travel';

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly conflictData?: unknown;

  constructor(params: { message: string; code: string; status: number; conflictData?: unknown }) {
    super(params.message);
    this.name = 'AppError';
    this.code = params.code;
    this.status = params.status;
    this.conflictData = params.conflictData;
  }
}

const FRIENDLY_ERROR_MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: 'Your guest session expired. Refresh the page and try again.',
  NOT_A_MEMBER: 'You are not a member of this trip yet. Join with the invite link or code first.',
  ADMIN_REQUIRED: 'Only a Trip Admin can perform this action.',
  OVERRIDE_REQUIRES_ADMIN: 'Only a Trip Admin can include someone outside their join/leave dates.',
  CANNOT_EDIT_EXPENSE: 'Only the payer, the person who added this expense, or a Trip Admin can edit it.',
  CANNOT_DELETE_EXPENSE: 'Only the payer, the person who added this expense, or a Trip Admin can delete it.',
  INVALID_JOIN_CODE: 'No trip matches that 6-character join code. Double-check the code and try again.',
  TRIP_NOT_FOUND: 'This trip could not be found.',
  TRIP_CLOSED: 'This trip is closed. An Admin can reopen it in Settings if edits are needed.',
  DUPLICATE_MEMBER_NAME: 'Someone with that exact name is already in this trip. Claim their spot or add your last initial.',
  MEMBER_ALREADY_CLAIMED: 'That member profile is already linked to another device.',
  MEMBER_ACTIVE_IN_ANOTHER_BROWSER: 'That demo member is currently active in another open browser window.',
  LAST_ADMIN: 'Every trip needs at least one Admin. Promote someone else before stepping down.',
  MIN_TWO_STOPS: 'A route must keep at least 2 stops (Origin and Destination).',
  ORIGIN_DESTINATION_REQUIRED: 'Please enter both an origin and a destination.',
  ANCHOR_NOT_FOUND: 'Another member just reordered the route. Your view has been refreshed.',
  VERSION_CONFLICT: 'Another trip member edited this item at the same time.',
  STOP_DATE_OUT_OF_RANGE: 'Stop arrival/departure dates must fall within the trip start and end dates.',
  INVALID_STOP_TIMES: 'Stop departure time cannot be earlier than arrival time.',
  EXPENSE_AFTER_TRIP_END: 'Expense date cannot be after the trip end date.',
  EXPENSE_BEFORE_TRIP_START:
    'Expense date is before the trip start date. Tick "Up-Front / Fixed Booking" if booked in advance.',
  JOIN_DATE_BEFORE_TRIP: 'Join date cannot be earlier than the trip start date.',
  JOIN_DATE_AFTER_TRIP: 'Join date cannot be after the trip end date.',
};

function toAppError(err: PostgrestError): AppError {
  const rawTag = err.message?.trim() ?? 'UNKNOWN_ERROR';
  const sqlState = err.code ?? '';
  const statusMatch = /^PT(\d{3})$/.exec(sqlState);
  const status = statusMatch ? Number(statusMatch[1]) : 400;

  let conflictData: unknown = undefined;
  if (rawTag === 'VERSION_CONFLICT' && err.details) {
    try {
      conflictData = JSON.parse(err.details);
    } catch {
      conflictData = undefined;
    }
  }

  const friendly =
    (err.details && !err.details.startsWith('{') ? err.details : undefined) ??
    FRIENDLY_ERROR_MESSAGES[rawTag] ??
    (err.message || 'Something went wrong.');

  return new AppError({
    message: friendly,
    code: rawTag,
    status,
    conflictData,
  });
}

async function callRpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  await ensureAnonSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    throw toAppError(error);
  }
  return data as T;
}

/* ============================= Public RPC API ============================= */

export async function rpcCreateTrip(input: {
  name: string;
  startDate: string;
  endDate: string;
  currency: string;
  currencyExponent: 0 | 2 | 3;
  timezone?: string;
  origin: { name: string; place_label?: string | null; lat?: number | null; lng?: number | null };
  destination: {
    name: string;
    place_label?: string | null;
    lat?: number | null;
    lng?: number | null;
    leg_mode?: TravelMode;
    leg_duration_minutes?: number | null;
    leg_distance_km?: number | null;
  };
  myName: string;
  budgetMinor?: number | null;
}): Promise<{ trip_id: string; join_code: string; member_id: string }> {
  return callRpc('create_trip', {
    p_name: input.name,
    p_start_date: input.startDate,
    p_end_date: input.endDate,
    p_currency: input.currency,
    p_currency_exponent: input.currencyExponent,
    p_timezone: input.timezone ?? 'Asia/Kolkata',
    p_origin: input.origin,
    p_destination: input.destination,
    p_my_name: input.myName,
    p_budget_minor: input.budgetMinor ?? null,
  });
}

export async function rpcGetTripPreview(joinCode: string): Promise<TripPreview> {
  return callRpc('get_trip_preview', { p_join_code: joinCode });
}

export async function rpcJoinTrip(input: {
  joinCode: string;
  displayName?: string;
  claimMemberId?: string;
  joinedAt?: string | null;
  avatarUrl?: string | null;
}): Promise<{ trip_id: string; member_id: string; joined_at: string }> {
  const args: Record<string, unknown> = {
    p_join_code: input.joinCode,
    p_display_name: input.displayName ?? null,
    p_claim_member_id: input.claimMemberId ?? null,
  };
  if (input.joinedAt || input.avatarUrl) {
    args.p_joined_at = input.joinedAt ?? null;
    args.p_avatar_url = input.avatarUrl ?? null;
  }
  return callRpc('join_trip', args);
}

export async function rpcGetTripBundle(tripId: string): Promise<TripBundle> {
  return callRpc('get_trip_bundle', { p_trip_id: tripId });
}

export async function rpcUpdateTrip(input: {
  tripId: string;
  patch: Partial<{
    name: string;
    start_date: string;
    end_date: string;
    timezone: string;
    budget_minor: number | null;
  }>;
  expectedVersion: number;
}): Promise<TripRecord> {
  return callRpc('update_trip', {
    p_trip_id: input.tripId,
    p_patch: input.patch,
    p_expected_version: input.expectedVersion,
  });
}

export async function rpcCloseTrip(tripId: string): Promise<TripRecord> {
  return callRpc('close_trip', { p_trip_id: tripId });
}

export async function rpcReopenTrip(tripId: string): Promise<TripRecord> {
  return callRpc('reopen_trip', { p_trip_id: tripId });
}

export async function rpcRegenerateJoinCode(tripId: string): Promise<string> {
  return callRpc('regenerate_join_code', { p_trip_id: tripId });
}

export async function rpcAddMember(input: {
  tripId: string;
  displayName: string;
  joinedAt?: string | null;
}): Promise<MemberRecord> {
  return callRpc('add_member', {
    p_trip_id: input.tripId,
    p_display_name: input.displayName,
    p_joined_at: input.joinedAt ?? null,
  });
}

export async function rpcUpdateMember(input: {
  memberId: string;
  patch: Record<string, unknown>;
  expectedVersion: number;
}): Promise<MemberRecord> {
  return callRpc('update_member', {
    p_member_id: input.memberId,
    p_patch: input.patch,
    p_expected_version: input.expectedVersion,
  });
}

export async function rpcMarkMemberLeft(input: {
  memberId: string;
  leftAt?: string;
}): Promise<MemberRecord> {
  return callRpc('mark_member_left', {
    p_member_id: input.memberId,
    p_left_at: input.leftAt ?? new Date().toISOString(),
  });
}

export async function rpcMarkMemberReturned(memberId: string): Promise<MemberRecord> {
  return callRpc('mark_member_returned', { p_member_id: memberId });
}

export async function rpcUnlinkMemberDevice(memberId: string): Promise<MemberRecord> {
  return callRpc('unlink_member_device', { p_member_id: memberId });
}

export async function rpcDemoSwitchIdentity(memberId: string): Promise<MemberRecord> {
  return callRpc('demo_switch_identity', { p_member_id: memberId });
}

export async function rpcAddStop(input: {
  tripId: string;
  afterStopId: string | null;
  stop: {
    id?: string;
    name: string;
    place_label?: string | null;
    lat?: number | null;
    lng?: number | null;
    arrive_at?: string | null;
    depart_at?: string | null;
    stay_minutes?: number | null;
    notes?: string | null;
    leg_mode?: TravelMode | null;
    leg_notes?: string | null;
    leg_duration_minutes?: number | null;
    leg_distance_km?: number | null;
  };
}): Promise<StopRecord> {
  return callRpc('add_stop', {
    p_trip_id: input.tripId,
    p_after_stop_id: input.afterStopId,
    p_stop: input.stop,
  });
}

export async function rpcUpdateStop(input: {
  stopId: string;
  patch: Record<string, unknown>;
  expectedVersion: number;
}): Promise<StopRecord> {
  return callRpc('update_stop', {
    p_stop_id: input.stopId,
    p_patch: input.patch,
    p_expected_version: input.expectedVersion,
  });
}

export async function rpcMoveStop(input: {
  stopId: string;
  afterStopId: string | null;
}): Promise<void> {
  return callRpc('move_stop', {
    p_stop_id: input.stopId,
    p_after_stop_id: input.afterStopId,
  });
}

export async function rpcDeleteStop(stopId: string): Promise<void> {
  return callRpc('delete_stop', { p_stop_id: stopId });
}

export async function rpcRestoreStop(stopId: string): Promise<StopRecord> {
  return callRpc('restore_stop', { p_stop_id: stopId });
}

export async function rpcSaveExpense(input: {
  tripId: string;
  expense: {
    id?: string;
    title: string;
    amount_minor: number;
    category: string;
    occurred_on: string;
    occurred_at?: string | null;
    paid_by: string;
    split_type: string;
    split_scope: string;
    is_fixed?: boolean;
    stop_id?: string | null;
    notes?: string | null;
  };
  splits: {
    member_id: string;
    value: number | null;
    include_override: boolean;
  }[];
  expectedVersion?: number | null;
}): Promise<ExpenseRecord> {
  return callRpc('save_expense', {
    p_trip_id: input.tripId,
    p_expense: input.expense,
    p_splits: input.splits,
    p_expected_version: input.expectedVersion ?? null,
  });
}

export async function rpcDeleteExpense(input: {
  expenseId: string;
  expectedVersion?: number | null;
}): Promise<void> {
  return callRpc('delete_expense', {
    p_expense_id: input.expenseId,
    p_expected_version: input.expectedVersion ?? null,
  });
}

export async function rpcRestoreExpense(expenseId: string): Promise<ExpenseRecord> {
  return callRpc('restore_expense', { p_expense_id: expenseId });
}

export async function rpcRecordPayment(input: {
  tripId: string;
  payment: {
    id?: string;
    from_member: string;
    to_member: string;
    amount_minor: number;
    paid_on?: string;
    method?: PaymentMethod;
    note?: string | null;
  };
}): Promise<PaymentRecord> {
  return callRpc('record_payment', {
    p_trip_id: input.tripId,
    p_payment: input.payment,
  });
}

export async function rpcDeletePayment(paymentId: string): Promise<void> {
  return callRpc('delete_payment', { p_payment_id: paymentId });
}

export async function rpcSeedDemoTrip(input?: {
  mode?: 'guided' | 'completed';
  myName?: string;
}): Promise<{ trip_id: string; join_code: string; mode: 'guided' | 'completed' }> {
  return callRpc('seed_demo_trip', {
    p_mode: input?.mode ?? 'guided',
    p_my_name: input?.myName ?? 'Aman',
  });
}

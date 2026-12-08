/**
 * TripSplit money engine.
 *
 * PURE & DETERMINISTIC:
 *  - no I/O, no Date.now(), no Math.random()
 *  - every money value is an integer number of minor units (paise for INR)
 *  - no floating-point arithmetic in any money path (weights use BigInt)
 *  - every output order is fully determined by the inputs (stable tie-breaks)
 *
 * Every public function that produces money values guarantees:
 *  - Σ shares of an expense === expense amount (exactly)
 *  - Σ net balances === 0 (exactly)
 *  - applying the settlement transfers zeroes every balance
 */

/* ============================== Primitives ============================== */

/** Integer amount in the currency's minor unit (paise for INR). */
export type Minor = number;
export type MemberId = string;
export type ExpenseId = string;
export type StopId = string;
/** 'YYYY-MM-DD' — a calendar date in the trip's local time zone. */
export type ISODate = string;
/** RFC 3339 instant, e.g. '2026-12-07T10:30:00Z' or '2026-12-07T16:00:00+05:30'. */
export type ISODateTime = string;

export const EXPENSE_CATEGORIES = [
  'stay',
  'food',
  'transport',
  'activities',
  'shopping',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SPLIT_TYPES = ['equal', 'exact', 'shares', 'percent'] as const;
export type SplitType = (typeof SPLIT_TYPES)[number];
export type SplitScope = 'everyone' | 'selected';

/** Percent splits are stored in basis points: 100% = 10000. */
export const PERCENT_SCALE = 10_000;
/** Upper bound for a single expense: 1,000,000,000.00 in a 2-decimal currency. */
export const MAX_AMOUNT_MINOR = 100_000_000_000;
/** Upper bound for a single "shares" weight. */
export const MAX_SHARE_WEIGHT = 1_000_000;
/** Above this many non-zero balances, simplifyDebts('auto') falls back to greedy. */
export const DEFAULT_OPTIMAL_LIMIT = 16;

export interface CurrencySpec {
  code: string;
  exponent: 0 | 2 | 3;
}

/* ================================ Inputs ================================ */

export interface MemberInput {
  id: MemberId;
  name: string;
  joinedAt: ISODateTime;
  leftAt: ISODateTime | null;
  /** Stable tie-break key (join sequence). Lower = earlier. */
  order: number;
}

export interface TripContext {
  /** IANA time zone, e.g. 'Asia/Kolkata'. */
  timeZone: string;
  startDate: ISODate;
  endDate: ISODate;
  currency: CurrencySpec;
  members: readonly MemberInput[];
}

export interface SplitEntryInput {
  memberId: MemberId;
  /** exact → Minor | shares → positive int | percent → basis points | equal → null */
  value: number | null;
  /** Admin explicitly included this person despite their join/leave window. */
  includeOverride: boolean;
}

export interface ExpenseInput {
  id: ExpenseId;
  title: string;
  amount: Minor;
  category: ExpenseCategory;
  occurredOn: ISODate;
  occurredAt: ISODateTime | null;
  paidBy: MemberId;
  splitType: SplitType;
  /** 'everyone' = all members present on that date (+ admin overrides). Only valid with 'equal'. */
  scope: SplitScope;
  splits: readonly SplitEntryInput[];
  isFixed: boolean;
  stopId: StopId | null;
}

export interface PaymentInput {
  id: string;
  from: MemberId;
  to: MemberId;
  amount: Minor;
  paidOn: ISODate;
}

/* ============================ Results / errors =========================== */

export type Result<T, E = SettlementError> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export type SettlementErrorCode =
  | 'INVALID_AMOUNT'
  | 'UNSAFE_INTEGER'
  | 'PARSE_ERROR'
  | 'INVALID_DATE'
  | 'NO_PARTICIPANTS'
  | 'NO_ELIGIBLE_PARTICIPANTS'
  | 'INELIGIBLE_PARTICIPANT'
  | 'OVERRIDE_REQUIRES_ADMIN'
  | 'UNKNOWN_MEMBER'
  | 'DUPLICATE_MEMBER'
  | 'INVALID_SCOPE'
  | 'EXACT_SUM_MISMATCH'
  | 'PERCENT_SUM_MISMATCH'
  | 'INVALID_SHARE_VALUE';

export interface SettlementError {
  code: SettlementErrorCode;
  /** Human-readable, safe to show in a popup. */
  message: string;
  details?: Record<string, unknown>;
}

export type SettlementWarningCode =
  | 'EXCLUDED_NOT_YET_JOINED'
  | 'EXCLUDED_ALREADY_LEFT'
  | 'SPLIT_REBALANCED'
  | 'NO_ELIGIBLE_PARTICIPANTS';

export interface SettlementWarning {
  code: SettlementWarningCode;
  expenseId: ExpenseId;
  memberId?: MemberId;
  message: string;
}

/** Thrown only on programmer error / corrupted data — never on user input. */
export class SettlementInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettlementInvariantError';
  }
}

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (
  code: SettlementErrorCode,
  message: string,
  details?: Record<string, unknown>,
): Result<never> => ({ ok: false, error: { code, message, details } });

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SettlementInvariantError(message);
}

function assertMinor(value: number, label: string): void {
  invariant(Number.isSafeInteger(value), `${label} must be a safe integer, got ${value}`);
}

/** Deterministic string comparison (code-unit order, locale-independent). */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/* ================================= Money ================================= */

const MONEY_RE = /^(\d+)(?:\.(\d*))?$/;

/**
 * Parse user input into minor units without floating point.
 * Accepts '1200', '1,200.50', '₹ 1,00,000.5', '.5'. Rejects negatives, letters,
 * and more decimals than the currency allows (e.g. '0.005' for INR).
 */
export function parseMoney(input: string, currency: CurrencySpec): Result<Minor> {
  const cleaned = String(input ?? '')
    .trim()
    .replace(/^[^\d.\-]+/, '') // leading currency symbol / code
    .replace(/[,\s_]/g, '');
  if (cleaned.startsWith('-')) {
    return fail('INVALID_AMOUNT', 'Amount cannot be negative.');
  }
  const normalized = cleaned.startsWith('.') ? `0${cleaned}` : cleaned;
  const m = MONEY_RE.exec(normalized);
  if (!m) return fail('PARSE_ERROR', 'Please enter a valid amount, e.g. 1200 or 1200.50.');
  const whole = m[1];
  const frac = m[2] ?? '';
  if (frac.length > currency.exponent) {
    return fail(
      'PARSE_ERROR',
      currency.exponent === 0
        ? `${currency.code} amounts cannot have decimals.`
        : `${currency.code} amounts can have at most ${currency.exponent} decimal places.`,
    );
  }
  const digits = (whole + frac.padEnd(currency.exponent, '0')).replace(/^0+(?=\d)/, '');
  const value = Number(digits);
  if (!Number.isSafeInteger(value) || value > MAX_AMOUNT_MINOR) {
    return fail('UNSAFE_INTEGER', 'That amount is too large.');
  }
  return ok(value);
}

/** '120050' paise → '1200.50'. Exact (string based). Used for CSV and UPI links. */
export function toMajorString(amount: Minor, currency: CurrencySpec): string {
  assertMinor(amount, 'amount');
  const negative = amount < 0;
  const abs = String(Math.abs(amount));
  if (currency.exponent === 0) return (negative ? '-' : '') + abs;
  const padded = abs.padStart(currency.exponent + 1, '0');
  const whole = padded.slice(0, -currency.exponent);
  const frac = padded.slice(-currency.exponent);
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

const moneyFormatters = new Map<string, Intl.NumberFormat>();

/** Display formatting, e.g. '₹1,200.50' (Indian digit grouping for en-IN). */
export function formatMoney(
  amount: Minor,
  currency: CurrencySpec,
  locale = 'en-IN',
): string {
  const key = `${locale}|${currency.code}|${currency.exponent}`;
  let fmt = moneyFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency.code,
      minimumFractionDigits: currency.exponent,
      maximumFractionDigits: currency.exponent,
    });
    moneyFormatters.set(key, fmt);
  }
  // Intl accepts decimal strings exactly (no float conversion of the money value).
  return fmt.format(toMajorString(amount, currency) as unknown as number);
}

/* ========================== Time & eligibility ========================== */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export function isISODate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

function parseInstant(value: ISODateTime, label: string): number {
  const t = Date.parse(value);
  invariant(Number.isFinite(t), `${label} is not a valid date-time: ${value}`);
  return t;
}

function localDateOfMs(ms: number, timeZone: string): ISODate {
  let fmt = dateFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatters.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The trip-local calendar date of an instant. */
export function localDateOf(instant: ISODateTime, timeZone: string): ISODate {
  return localDateOfMs(parseInstant(instant, 'instant'), timeZone);
}

/** Whole days from a to b (b − a) for 'YYYY-MM-DD' strings. */
export function daysBetween(a: ISODate, b: ISODate): number {
  invariant(isISODate(a) && isISODate(b), `invalid ISO dates: ${a}, ${b}`);
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}

export function addDays(date: ISODate, days: number): ISODate {
  invariant(isISODate(date), `invalid ISO date: ${date}`);
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** 1-based trip day. Day 1 = startDate. Values ≤ 0 mean "before the trip". */
export function tripDayNumber(date: ISODate, ctx: Pick<TripContext, 'startDate'>): number {
  return daysBetween(ctx.startDate, date) + 1;
}

export type Eligibility = 'eligible' | 'not_yet_joined' | 'already_left';

export interface ExpenseWhen {
  occurredOn: ISODate;
  occurredAt: ISODateTime | null;
}

/**
 * Was this member part of the trip when the expense happened?
 *
 * - Expense with an exact time: joinedAt ≤ occurredAt < leftAt.
 * - Expense with only a date: the member was present at any moment of that
 *   local calendar day. So someone joining Day 4 at 15:00 IS included in a
 *   Day-4 expense, and someone who left at Day-5 00:00 is NOT included in Day 5.
 */
export function eligibilityOf(
  member: MemberInput,
  when: ExpenseWhen,
  timeZone: string,
): Eligibility {
  const joined = parseInstant(member.joinedAt, `joinedAt of ${member.id}`);
  const left = member.leftAt === null ? null : parseInstant(member.leftAt, `leftAt of ${member.id}`);

  if (when.occurredAt) {
    const t = parseInstant(when.occurredAt, 'occurredAt');
    if (t < joined) return 'not_yet_joined';
    if (left !== null && t >= left) return 'already_left';
    return 'eligible';
  }

  const day = when.occurredOn;
  if (day < localDateOfMs(joined, timeZone)) return 'not_yet_joined';
  // Present on day D iff leftAt > start of D  ⟺  localDate(leftAt − 1ms) ≥ D
  if (left !== null && day > localDateOfMs(left - 1, timeZone)) return 'already_left';
  return 'eligible';
}

/** Members present for an expense — used as the default split selection in the UI. */
export function eligibleMembers(ctx: TripContext, when: ExpenseWhen): MemberInput[] {
  return sortMembers(ctx.members).filter(
    (m) => eligibilityOf(m, when, ctx.timeZone) === 'eligible',
  );
}

function sortMembers(members: readonly MemberInput[]): MemberInput[] {
  return [...members].sort((a, b) => a.order - b.order || cmpStr(a.id, b.id));
}

/* ========================= Allocation primitives ========================= */

/**
 * Equal split: everyone gets floor(total / n); the remaining r < n minor units
 * go one each to the first r ids in the given order. Σ === total, always.
 */
export function allocateEqual(total: Minor, orderedIds: readonly MemberId[]): Map<MemberId, Minor> {
  assertMinor(total, 'total');
  invariant(total >= 0, 'total must be non-negative');
  invariant(orderedIds.length > 0, 'allocateEqual needs at least one member');
  invariant(new Set(orderedIds).size === orderedIds.length, 'duplicate member in allocateEqual');
  const n = orderedIds.length;
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  const out = new Map<MemberId, Minor>();
  orderedIds.forEach((id, i) => out.set(id, base + (i < remainder ? 1 : 0)));
  return out;
}

/**
 * Proportional split by integer weights using the largest-remainder (Hamilton)
 * method in exact BigInt arithmetic. Ties are broken by input order.
 * Σ === total, always.
 */
export function allocateByWeights(
  total: Minor,
  weights: readonly { memberId: MemberId; weight: number }[],
): Map<MemberId, Minor> {
  assertMinor(total, 'total');
  invariant(total >= 0, 'total must be non-negative');
  invariant(weights.length > 0, 'allocateByWeights needs at least one member');
  invariant(
    new Set(weights.map((w) => w.memberId)).size === weights.length,
    'duplicate member in allocateByWeights',
  );
  for (const w of weights) {
    invariant(Number.isSafeInteger(w.weight) && w.weight >= 0, `invalid weight for ${w.memberId}`);
  }
  const W = weights.reduce((s, w) => s + BigInt(w.weight), 0n);
  invariant(W > 0n, 'weights must not all be zero');

  const T = BigInt(total);
  const rows = weights.map((w, index) => {
    const product = T * BigInt(w.weight);
    return { memberId: w.memberId, index, quota: product / W, rem: product % W };
  });
  let leftover = T - rows.reduce((s, r) => s + r.quota, 0n);
  const byRemainder = [...rows].sort((a, b) =>
    a.rem === b.rem ? a.index - b.index : a.rem > b.rem ? -1 : 1,
  );
  const bonus = new Set<MemberId>();
  for (const r of byRemainder) {
    if (leftover === 0n) break;
    bonus.add(r.memberId);
    leftover -= 1n;
  }
  const out = new Map<MemberId, Minor>();
  for (const r of rows) out.set(r.memberId, Number(r.quota) + (bonus.has(r.memberId) ? 1 : 0));
  return out;
}

/* ============================== Validation ============================== */

export interface ValidateOptions {
  /** When false, any includeOverride=true entry is rejected. Default: true. */
  actorIsAdmin?: boolean;
}

/**
 * Validate an expense before saving. Returns a user-friendly error suitable for
 * a popup. The same rules are mirrored in SQL (`_validate_expense`).
 */
export function validateExpense(
  expense: ExpenseInput,
  ctx: TripContext,
  opts: ValidateOptions = {},
): Result<void> {
  const actorIsAdmin = opts.actorIsAdmin ?? true;
  const members = new Map(ctx.members.map((m) => [m.id, m]));
  const cur = ctx.currency;

  if (!Number.isSafeInteger(expense.amount) || expense.amount <= 0) {
    return fail('INVALID_AMOUNT', 'Amount must be greater than zero.');
  }
  if (expense.amount > MAX_AMOUNT_MINOR) {
    return fail('UNSAFE_INTEGER', 'That amount is too large.');
  }
  if (!isISODate(expense.occurredOn)) {
    return fail('INVALID_DATE', 'Please pick a valid date for this expense.');
  }
  if (expense.occurredAt !== null && !Number.isFinite(Date.parse(expense.occurredAt))) {
    return fail('INVALID_DATE', 'Please pick a valid time for this expense.');
  }
  if (!members.has(expense.paidBy)) {
    return fail('UNKNOWN_MEMBER', 'The person who paid is not a member of this trip.');
  }
  if (expense.scope === 'everyone' && expense.splitType !== 'equal') {
    return fail('INVALID_SCOPE', '"Everyone" can only be used with an equal split.');
  }

  const seen = new Set<MemberId>();
  for (const s of expense.splits) {
    if (!members.has(s.memberId)) {
      return fail('UNKNOWN_MEMBER', 'One of the selected people is not a member of this trip.');
    }
    if (seen.has(s.memberId)) {
      return fail('DUPLICATE_MEMBER', `${members.get(s.memberId)!.name} is selected twice.`);
    }
    seen.add(s.memberId);
    if (s.includeOverride && !actorIsAdmin) {
      return fail(
        'OVERRIDE_REQUIRES_ADMIN',
        `Only the trip admin can include ${members.get(s.memberId)!.name} in an expense outside their trip dates.`,
      );
    }
  }

  const when: ExpenseWhen = { occurredOn: expense.occurredOn, occurredAt: expense.occurredAt };
  const eligibilityError = (m: MemberInput, e: Eligibility): Result<never> =>
    fail(
      'INELIGIBLE_PARTICIPANT',
      e === 'not_yet_joined'
        ? `${m.name} joined the trip after this expense's date, so they can't be charged for it. (An admin can include them explicitly.)`
        : `${m.name} had left the trip before this expense's date, so they can't be charged for it. (An admin can include them explicitly.)`,
      { memberId: m.id, eligibility: e },
    );

  if (expense.scope === 'everyone') {
    const present = ctx.members.filter(
      (m) =>
        eligibilityOf(m, when, ctx.timeZone) === 'eligible' ||
        expense.splits.some((s) => s.memberId === m.id && s.includeOverride),
    );
    if (present.length === 0) {
      return fail(
        'NO_ELIGIBLE_PARTICIPANTS',
        'Nobody was on the trip on this date. Check the expense date.',
      );
    }
    return ok(undefined);
  }

  if (expense.splits.length === 0) {
    return fail('NO_PARTICIPANTS', 'Select at least one person to split this expense with.');
  }
  for (const s of expense.splits) {
    const m = members.get(s.memberId)!;
    const e = eligibilityOf(m, when, ctx.timeZone);
    if (e !== 'eligible' && !s.includeOverride) return eligibilityError(m, e);
  }

  switch (expense.splitType) {
    case 'equal':
      return ok(undefined);
    case 'exact': {
      let sum = 0;
      for (const s of expense.splits) {
        if (s.value === null || !Number.isSafeInteger(s.value) || s.value < 0) {
          return fail(
            'INVALID_SHARE_VALUE',
            `Enter an amount for ${members.get(s.memberId)!.name}.`,
          );
        }
        sum += s.value;
      }
      if (sum !== expense.amount) {
        const diff = expense.amount - sum;
        return fail(
          'EXACT_SUM_MISMATCH',
          diff > 0
            ? `The amounts add up to ${formatMoney(sum, cur)}, which is ${formatMoney(diff, cur)} less than the total ${formatMoney(expense.amount, cur)}.`
            : `The amounts add up to ${formatMoney(sum, cur)}, which is ${formatMoney(-diff, cur)} more than the total ${formatMoney(expense.amount, cur)}.`,
          { sum, amount: expense.amount, diff },
        );
      }
      return ok(undefined);
    }
    case 'percent': {
      let sum = 0;
      for (const s of expense.splits) {
        if (s.value === null || !Number.isSafeInteger(s.value) || s.value < 0 || s.value > PERCENT_SCALE) {
          return fail('INVALID_SHARE_VALUE', `Enter a percentage for ${members.get(s.memberId)!.name}.`);
        }
        sum += s.value;
      }
      if (sum !== PERCENT_SCALE) {
        return fail(
          'PERCENT_SUM_MISMATCH',
          `Percentages must add up to 100% (currently ${(sum / 100).toFixed(2)}%).`,
          { sum },
        );
      }
      return ok(undefined);
    }
    case 'shares': {
      for (const s of expense.splits) {
        if (s.value === null || !Number.isSafeInteger(s.value) || s.value <= 0 || s.value > MAX_SHARE_WEIGHT) {
          return fail(
            'INVALID_SHARE_VALUE',
            `Shares for ${members.get(s.memberId)!.name} must be a whole number of at least 1.`,
          );
        }
      }
      return ok(undefined);
    }
  }
}

/* ============================== Resolution ============================== */

export interface ResolvedShare {
  memberId: MemberId;
  amount: Minor;
  overridden: boolean;
}

export interface ExcludedMember {
  memberId: MemberId;
  reason: Exclude<Eligibility, 'eligible'>;
}

export interface ResolvedExpense {
  expense: ExpenseInput;
  /** Invariant: Σ amount === expense.amount. Sorted: payer first, then join order. */
  shares: ResolvedShare[];
  excluded: ExcludedMember[];
  warnings: SettlementWarning[];
}

/**
 * Turn an expense into exact per-person shares, applying the join/leave rule.
 * Never throws on stale-but-valid data (e.g. someone was retroactively marked as
 * left): it rebalances and reports a warning instead.
 */
export function resolveExpense(expense: ExpenseInput, ctx: TripContext): ResolvedExpense {
  assertMinor(expense.amount, `amount of expense ${expense.id}`);
  invariant(expense.amount > 0, `expense ${expense.id} must have a positive amount`);
  const members = new Map(ctx.members.map((m) => [m.id, m]));
  invariant(members.has(expense.paidBy), `unknown payer ${expense.paidBy} on expense ${expense.id}`);

  const when: ExpenseWhen = { occurredOn: expense.occurredOn, occurredAt: expense.occurredAt };
  const splitByMember = new Map(expense.splits.map((s) => [s.memberId, s]));
  for (const id of splitByMember.keys()) {
    invariant(members.has(id), `unknown member ${id} on expense ${expense.id}`);
  }

  const candidates: { member: MemberInput; entry: SplitEntryInput | undefined }[] =
    expense.scope === 'everyone'
      ? ctx.members.map((m) => ({ member: m, entry: splitByMember.get(m.id) }))
      : expense.splits.map((s) => ({ member: members.get(s.memberId)!, entry: s }));

  const warnings: SettlementWarning[] = [];
  const excluded: ExcludedMember[] = [];
  const included: { member: MemberInput; entry: SplitEntryInput | undefined; overridden: boolean }[] = [];

  for (const c of candidates) {
    const e = eligibilityOf(c.member, when, ctx.timeZone);
    const override = c.entry?.includeOverride === true;
    if (e === 'eligible' || override) {
      included.push({ member: c.member, entry: c.entry, overridden: e !== 'eligible' && override });
    } else {
      excluded.push({ memberId: c.member.id, reason: e });
      if (expense.scope === 'selected') {
        warnings.push({
          code: e === 'not_yet_joined' ? 'EXCLUDED_NOT_YET_JOINED' : 'EXCLUDED_ALREADY_LEFT',
          expenseId: expense.id,
          memberId: c.member.id,
          message:
            e === 'not_yet_joined'
              ? `${c.member.name} was not charged: they joined after this expense.`
              : `${c.member.name} was not charged: they had left before this expense.`,
        });
      }
    }
  }

  // Canonical order: payer first (absorbs leftover paise), then join order, then id.
  included.sort((a, b) => {
    const ap = a.member.id === expense.paidBy ? 0 : 1;
    const bp = b.member.id === expense.paidBy ? 0 : 1;
    return ap - bp || a.member.order - b.member.order || cmpStr(a.member.id, b.member.id);
  });

  const payerAbsorbs = (): ResolvedExpense => {
    warnings.push({
      code: 'NO_ELIGIBLE_PARTICIPANTS',
      expenseId: expense.id,
      message: `Nobody in the split was on the trip for "${expense.title}", so it is counted only against the payer.`,
    });
    return {
      expense,
      shares: [{ memberId: expense.paidBy, amount: expense.amount, overridden: false }],
      excluded,
      warnings,
    };
  };

  if (included.length === 0) return payerAbsorbs();

  let allocation: Map<MemberId, Minor>;
  const ids = included.map((i) => i.member.id);
  const value = (i: (typeof included)[number]) => {
    const v = i.entry?.value ?? 0;
    return Number.isSafeInteger(v) && v > 0 ? v : 0;
  };

  switch (expense.splitType) {
    case 'equal':
      allocation = allocateEqual(expense.amount, ids);
      break;
    case 'shares':
    case 'percent': {
      const weights = included.map((i) => ({ memberId: i.member.id, weight: value(i) }));
      if (weights.every((w) => w.weight === 0)) return payerAbsorbs();
      allocation = allocateByWeights(expense.amount, weights);
      if (excluded.length > 0 && expense.scope === 'selected') {
        warnings.push({
          code: 'SPLIT_REBALANCED',
          expenseId: expense.id,
          message: `"${expense.title}" was re-split among the remaining people because someone was outside their trip dates.`,
        });
      }
      break;
    }
    case 'exact': {
      const sum = included.reduce((s, i) => s + value(i), 0);
      if (sum === expense.amount) {
        allocation = new Map(included.map((i) => [i.member.id, value(i)]));
      } else {
        // Stale data (retroactive leave) or legacy rows: rebalance proportionally.
        allocation =
          sum > 0
            ? allocateByWeights(
                expense.amount,
                included.map((i) => ({ memberId: i.member.id, weight: value(i) })),
              )
            : allocateEqual(expense.amount, ids);
        warnings.push({
          code: 'SPLIT_REBALANCED',
          expenseId: expense.id,
          message: `"${expense.title}" exact amounts no longer add up (someone is outside their trip dates), so it was re-split proportionally. Please review it.`,
        });
      }
      break;
    }
  }

  const shares: ResolvedShare[] = included.map((i) => ({
    memberId: i.member.id,
    amount: allocation.get(i.member.id) ?? 0,
    overridden: i.overridden,
  }));
  const total = shares.reduce((s, x) => s + x.amount, 0);
  invariant(total === expense.amount, `shares of ${expense.id} sum to ${total}, expected ${expense.amount}`);
  return { expense, shares, excluded, warnings };
}

/* =============================== Balances =============================== */

export interface MemberBalance {
  memberId: MemberId;
  /** Σ expenses this person paid. */
  paid: Minor;
  /** Σ this person's own shares (their own share of what they paid is included here). */
  consumed: Minor;
  /** Settle-up payments this person made. */
  sent: Minor;
  /** Settle-up payments this person received. */
  received: Minor;
  /** paid − consumed + sent − received. > 0 ⇒ is owed money, < 0 ⇒ owes money. */
  net: Minor;
}

export interface BalanceSheet {
  asOf: ISODate | null;
  /** Σ of all expense amounts included. */
  total: Minor;
  /** One row per member, in join order. Invariant: Σ net === 0. */
  balances: MemberBalance[];
  resolved: ResolvedExpense[];
  warnings: SettlementWarning[];
}

function sortExpenses(expenses: readonly ExpenseInput[]): ExpenseInput[] {
  return [...expenses].sort(
    (a, b) => cmpStr(a.occurredOn, b.occurredOn) || cmpStr(a.occurredAt ?? '', b.occurredAt ?? '') || cmpStr(a.id, b.id),
  );
}

function checkPayment(p: PaymentInput, members: Set<MemberId>): void {
  assertMinor(p.amount, `amount of payment ${p.id}`);
  invariant(p.amount > 0, `payment ${p.id} must be positive`);
  invariant(p.from !== p.to, `payment ${p.id} is to self`);
  invariant(members.has(p.from) && members.has(p.to), `payment ${p.id} references unknown member`);
}

/**
 * Running balances. With `asOf`, only expenses/payments dated on or before that
 * day are counted ("balance at any point in the trip").
 */
export function computeBalances(
  ctx: TripContext,
  expenses: readonly ExpenseInput[],
  payments: readonly PaymentInput[] = [],
  opts: { asOf?: ISODate } = {},
): BalanceSheet {
  const asOf = opts.asOf ?? null;
  const ordered = sortMembers(ctx.members);
  const rows = new Map<MemberId, MemberBalance>(
    ordered.map((m) => [m.id, { memberId: m.id, paid: 0, consumed: 0, sent: 0, received: 0, net: 0 }]),
  );
  const memberIds = new Set(rows.keys());

  const resolved: ResolvedExpense[] = [];
  const warnings: SettlementWarning[] = [];
  let total = 0;

  for (const e of sortExpenses(expenses)) {
    if (asOf !== null && e.occurredOn > asOf) continue;
    const r = resolveExpense(e, ctx);
    resolved.push(r);
    warnings.push(...r.warnings);
    total += e.amount;
    rows.get(e.paidBy)!.paid += e.amount;
    for (const s of r.shares) rows.get(s.memberId)!.consumed += s.amount;
  }

  for (const p of payments) {
    if (asOf !== null && p.paidOn > asOf) continue;
    checkPayment(p, memberIds);
    rows.get(p.from)!.sent += p.amount;
    rows.get(p.to)!.received += p.amount;
  }

  let sum = 0;
  for (const b of rows.values()) {
    b.net = b.paid - b.consumed + b.sent - b.received;
    assertMinor(b.net, `net of ${b.memberId}`);
    sum += b.net;
  }
  invariant(sum === 0, `net balances sum to ${sum}, expected 0`);

  return { asOf, total, balances: [...rows.values()], resolved, warnings };
}

export interface TimelinePoint {
  date: ISODate;
  day: number;
  nets: Record<MemberId, Minor>;
}

/**
 * Net balance of every member at the end of each day, from the earliest of
 * (trip start, first expense/payment) to the latest of (trip end, last
 * expense/payment). Capped at 400 days.
 */
export function balanceTimeline(
  ctx: TripContext,
  expenses: readonly ExpenseInput[],
  payments: readonly PaymentInput[] = [],
): TimelinePoint[] {
  const dates = [
    ctx.startDate,
    ctx.endDate,
    ...expenses.map((e) => e.occurredOn),
    ...payments.map((p) => p.paidOn),
  ].sort(cmpStr);
  const first = dates[0];
  const last = dates[dates.length - 1];
  const span = Math.min(daysBetween(first, last), 399);

  const deltas = new Map<ISODate, Map<MemberId, Minor>>();
  const bump = (date: ISODate, id: MemberId, v: Minor) => {
    let m = deltas.get(date);
    if (!m) deltas.set(date, (m = new Map()));
    m.set(id, (m.get(id) ?? 0) + v);
  };
  const memberIds = new Set(ctx.members.map((m) => m.id));
  for (const e of expenses) {
    const r = resolveExpense(e, ctx);
    bump(e.occurredOn, e.paidBy, e.amount);
    for (const s of r.shares) bump(e.occurredOn, s.memberId, -s.amount);
  }
  for (const p of payments) {
    checkPayment(p, memberIds);
    bump(p.paidOn, p.from, p.amount);
    bump(p.paidOn, p.to, -p.amount);
  }

  const running: Record<MemberId, Minor> = Object.fromEntries(
    sortMembers(ctx.members).map((m) => [m.id, 0]),
  );
  // Anything dated before `first` cannot exist (first is the min), anything after the cap is folded in at the end.
  const points: TimelinePoint[] = [];
  const sortedDeltaDates = [...deltas.keys()].sort(cmpStr);
  let cursor = 0;
  for (let i = 0; i <= span; i++) {
    const date = addDays(first, i);
    const isLast = i === span;
    while (cursor < sortedDeltaDates.length && (sortedDeltaDates[cursor] <= date || isLast)) {
      for (const [id, v] of deltas.get(sortedDeltaDates[cursor])!) running[id] += v;
      cursor++;
    }
    points.push({ date, day: tripDayNumber(date, ctx), nets: { ...running } });
  }
  return points;
}

/** Per-member line items explaining a balance ("Why this amount?"). */
export interface LedgerLine {
  expenseId: ExpenseId;
  title: string;
  occurredOn: ISODate;
  paid: Minor;
  share: Minor;
  /** paid − share for this line. */
  effect: Minor;
  excludedReason: Exclude<Eligibility, 'eligible'> | null;
  overridden: boolean;
}

export function memberLedger(memberId: MemberId, sheet: BalanceSheet): LedgerLine[] {
  const lines: LedgerLine[] = [];
  for (const r of sheet.resolved) {
    const paid = r.expense.paidBy === memberId ? r.expense.amount : 0;
    const shareRow = r.shares.find((s) => s.memberId === memberId);
    const excludedRow = r.excluded.find((x) => x.memberId === memberId);
    if (paid === 0 && !shareRow && !excludedRow) continue;
    const share = shareRow?.amount ?? 0;
    lines.push({
      expenseId: r.expense.id,
      title: r.expense.title,
      occurredOn: r.expense.occurredOn,
      paid,
      share,
      effect: paid - share,
      excludedReason: excludedRow?.reason ?? null,
      overridden: shareRow?.overridden ?? false,
    });
  }
  return lines;
}

/* =========================== Debt simplification ========================== */

export interface Transfer {
  from: MemberId;
  to: MemberId;
  amount: Minor;
}

export type SimplifyStrategy = 'auto' | 'optimal' | 'greedy';

export interface SimplifyOptions {
  strategy?: SimplifyStrategy;
  /** Max non-zero balances for the exact algorithm in 'auto' mode. Default 16. */
  optimalLimit?: number;
  /** Optional canonical member order for deterministic tie-breaking. */
  order?: readonly MemberId[];
}

interface NetRow {
  memberId: MemberId;
  net: Minor;
  rank: number;
}

/** Greedy min-cash-flow: repeatedly settle the largest creditor with the largest debtor. */
function greedySettle(rows: NetRow[]): Transfer[] {
  const work = rows.map((r) => ({ ...r }));
  const out: Transfer[] = [];
  for (;;) {
    let cred: (typeof work)[number] | null = null;
    let debt: (typeof work)[number] | null = null;
    for (const r of work) {
      if (r.net > 0 && (!cred || r.net > cred.net || (r.net === cred.net && r.rank < cred.rank))) cred = r;
      if (r.net < 0 && (!debt || r.net < debt.net || (r.net === debt.net && r.rank < debt.rank))) debt = r;
    }
    if (!cred || !debt) break;
    const amount = Math.min(cred.net, -debt.net);
    out.push({ from: debt.memberId, to: cred.memberId, amount });
    cred.net -= amount;
    debt.net += amount;
  }
  return out;
}

/**
 * Exact minimum: min transfers = k − (max number of disjoint zero-sum groups).
 * Bitmask DP, O(2^k · k). Each zero-sum group is then settled greedily, which
 * takes exactly (size − 1) transfers.
 */
function optimalSettle(rows: NetRow[]): Transfer[] {
  const k = rows.length;
  if (k === 0) return [];
  const size = 1 << k;
  const sum = new Float64Array(size); // exact: |values| < 2^53
  const dp = new Int8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = mask & -mask;
    const bit = 31 - Math.clz32(low);
    sum[mask] = sum[mask ^ low] + rows[bit].net;
    let best = 0;
    for (let i = 0; i < k; i++) {
      if (mask & (1 << i)) {
        const v = dp[mask ^ (1 << i)];
        if (v > best) best = v;
      }
    }
    dp[mask] = best + (sum[mask] === 0 ? 1 : 0);
  }

  // Reconstruct a removal chain; zero-sum masks along it delimit the groups.
  const groups: NetRow[][] = [];
  let mask = size - 1;
  let groupStart = mask;
  while (mask !== 0) {
    const gain = sum[mask] === 0 ? 1 : 0;
    let next = -1;
    for (let i = 0; i < k; i++) {
      if (mask & (1 << i) && dp[mask ^ (1 << i)] + gain === dp[mask]) {
        next = mask ^ (1 << i);
        break;
      }
    }
    invariant(next >= 0, 'debt simplification reconstruction failed');
    mask = next;
    if (sum[mask] === 0) {
      const groupMask = groupStart ^ mask;
      groups.push(rows.filter((_, i) => groupMask & (1 << i)));
      groupStart = mask;
    }
  }
  return groups.flatMap((g) => greedySettle(g));
}

/**
 * Minimise the number of payments needed to settle all balances.
 * Circular debts (A→B→C→A) cancel automatically because only net balances are used.
 * Output order is deterministic (by debtor join order, then creditor join order).
 */
export function simplifyDebts(
  nets: readonly { memberId: MemberId; net: Minor }[],
  opts: SimplifyOptions = {},
): Transfer[] {
  const strategy = opts.strategy ?? 'auto';
  const limit = opts.optimalLimit ?? DEFAULT_OPTIMAL_LIMIT;
  invariant(new Set(nets.map((n) => n.memberId)).size === nets.length, 'duplicate member in nets');
  let sum = 0;
  for (const n of nets) {
    assertMinor(n.net, `net of ${n.memberId}`);
    sum += n.net;
  }
  invariant(sum === 0, `balances must sum to 0 (got ${sum})`);

  const rank = new Map<MemberId, number>();
  if (opts.order) {
    opts.order.forEach((id, i) => rank.set(id, i));
  }
  nets.forEach((n, i) => {
    if (!rank.has(n.memberId)) rank.set(n.memberId, (opts.order?.length ?? 0) + i);
  });
  const rows: NetRow[] = nets
    .filter((n) => n.net !== 0)
    .map((n) => ({ memberId: n.memberId, net: n.net, rank: rank.get(n.memberId)! }));

  const useOptimal =
    strategy === 'optimal' || (strategy === 'auto' && rows.length <= Math.min(limit, 24));
  invariant(!(strategy === 'optimal' && rows.length > 24), 'optimal strategy supports at most 24 non-zero balances');
  const transfers = useOptimal ? optimalSettle(rows) : greedySettle(rows);

  return transfers
    .filter((t) => t.amount > 0)
    .sort((a, b) => rank.get(a.from)! - rank.get(b.from)! || rank.get(a.to)! - rank.get(b.to)!);
}

/**
 * Number of payments needed WITHOUT simplification (each person pays back each
 * payer they owe, after netting each pair). Used for the "7 → 3 payments" badge.
 */
export function countNaiveTransfers(resolved: readonly ResolvedExpense[]): number {
  const pair = new Map<string, Minor>();
  for (const r of resolved) {
    for (const s of r.shares) {
      if (s.memberId === r.expense.paidBy || s.amount === 0) continue;
      const [a, b] = [s.memberId, r.expense.paidBy].sort(cmpStr);
      const sign = a === s.memberId ? 1 : -1; // + means a owes b
      const key = `${a}\u0000${b}`;
      pair.set(key, (pair.get(key) ?? 0) + sign * s.amount);
    }
  }
  let count = 0;
  for (const v of pair.values()) if (v !== 0) count++;
  return count;
}

/* ================================ Report ================================ */

export interface TripReport {
  total: Minor;
  memberCount: number;
  perMember: { memberId: MemberId; paid: Minor; consumed: Minor; net: Minor }[];
  /** All six categories, fixed order (stable chart colours). */
  byCategory: { category: ExpenseCategory; amount: Minor }[];
  byDay: {
    date: ISODate;
    day: number;
    amount: Minor;
    byCategory: Record<ExpenseCategory, Minor>;
  }[];
  byStop: { stopId: StopId | null; amount: Minor }[];
  /** Remaining payments after any recorded settle-up payments. */
  settlement: Transfer[];
  naiveTransferCount: number;
  warnings: SettlementWarning[];
}

const emptyCategoryRecord = (): Record<ExpenseCategory, Minor> =>
  Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0])) as Record<ExpenseCategory, Minor>;

export function buildTripReport(
  ctx: TripContext,
  expenses: readonly ExpenseInput[],
  payments: readonly PaymentInput[] = [],
  opts: SimplifyOptions = {},
): TripReport {
  const sheet = computeBalances(ctx, expenses, payments);

  const byCat = emptyCategoryRecord();
  const days = new Map<ISODate, { amount: Minor; byCategory: Record<ExpenseCategory, Minor> }>();
  const stops = new Map<StopId | null, Minor>();
  for (const r of sheet.resolved) {
    const e = r.expense;
    byCat[e.category] += e.amount;
    let d = days.get(e.occurredOn);
    if (!d) days.set(e.occurredOn, (d = { amount: 0, byCategory: emptyCategoryRecord() }));
    d.amount += e.amount;
    d.byCategory[e.category] += e.amount;
    stops.set(e.stopId, (stops.get(e.stopId) ?? 0) + e.amount);
  }

  return {
    total: sheet.total,
    memberCount: ctx.members.length,
    perMember: sheet.balances.map(({ memberId, paid, consumed, net }) => ({ memberId, paid, consumed, net })),
    byCategory: EXPENSE_CATEGORIES.map((category) => ({ category, amount: byCat[category] })),
    byDay: [...days.entries()]
      .sort(([a], [b]) => cmpStr(a, b))
      .map(([date, d]) => ({ date, day: tripDayNumber(date, ctx), ...d })),
    byStop: [...stops.entries()]
      .sort(([a], [b]) => cmpStr(a ?? '\uffff', b ?? '\uffff'))
      .map(([stopId, amount]) => ({ stopId, amount })),
    settlement: simplifyDebts(
      sheet.balances.map((b) => ({ memberId: b.memberId, net: b.net })),
      opts,
    ),
    naiveTransferCount: countNaiveTransfers(sheet.resolved),
    warnings: sheet.warnings,
  };
}

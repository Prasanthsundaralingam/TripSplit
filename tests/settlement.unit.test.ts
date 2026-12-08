import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  allocateEqual,
  balanceTimeline,
  buildTripReport,
  computeBalances,
  countNaiveTransfers,
  eligibilityOf,
  formatMoney,
  localDateOf,
  memberLedger,
  parseMoney,
  resolveExpense,
  simplifyDebts,
  toMajorString,
  tripDayNumber,
  validateExpense,
  type CurrencySpec,
  type ExpenseInput,
  type MemberInput,
  type TripContext,
} from '@/lib/settlement';

/* ------------------------------- fixtures ------------------------------- */

const INR: CurrencySpec = { code: 'INR', exponent: 2 };
const JPY: CurrencySpec = { code: 'JPY', exponent: 0 };
const TZ = 'Asia/Kolkata';
/** Trip Day N (1-based) starting 2026-12-01 → 'YYYY-MM-DD'. */
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
/** IST instant on trip Day N. */
const at = (n: number, hhmm = '08:00') => `${day(n)}T${hhmm}:00+05:30`;

const member = (id: string, order: number, joinedAt = at(1), leftAt: string | null = null): MemberInput => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  joinedAt,
  leftAt,
  order,
});

function trip(members: MemberInput[]): TripContext {
  return { timeZone: TZ, startDate: day(1), endDate: day(6), currency: INR, members };
}

let seq = 0;
function expense(p: Partial<ExpenseInput> & Pick<ExpenseInput, 'amount' | 'paidBy'>): ExpenseInput {
  seq += 1;
  return {
    id: p.id ?? `e${String(seq).padStart(3, '0')}`,
    title: p.title ?? `Expense ${seq}`,
    category: p.category ?? 'other',
    occurredOn: p.occurredOn ?? day(1),
    occurredAt: p.occurredAt ?? null,
    splitType: p.splitType ?? 'equal',
    scope: p.scope ?? (p.splits ? 'selected' : 'everyone'),
    splits: p.splits ?? [],
    isFixed: p.isFixed ?? false,
    stopId: p.stopId ?? null,
    ...p,
  };
}
const sel = (...ids: string[]) => ids.map((memberId) => ({ memberId, value: null, includeOverride: false }));
const nets = (ctx: TripContext, es: ExpenseInput[]) =>
  Object.fromEntries(computeBalances(ctx, es).balances.map((b) => [b.memberId, b.net]));

/* ================================ money ================================ */

describe('parseMoney (string → paise, no floats)', () => {
  it.each([
    ['1200', 120000],
    ['1,200.50', 120050],
    ['₹ 1,00,000.5', 10000050],
    ['.5', 50],
    ['0.01', 1],
    ['  42  ', 4200],
    ['0', 0],
  ])('parses %s → %d', (input, expected) => {
    expect(parseMoney(input, INR)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ['0.005', 'PARSE_ERROR'],
    ['-5', 'INVALID_AMOUNT'],
    ['abc', 'PARSE_ERROR'],
    ['', 'PARSE_ERROR'],
    ['12.3.4', 'PARSE_ERROR'],
    ['99999999999999', 'UNSAFE_INTEGER'],
  ])('rejects %s with %s', (input, code) => {
    const r = parseMoney(input, INR);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe(code);
  });

  it('respects zero-decimal currencies', () => {
    expect(parseMoney('100', JPY)).toEqual({ ok: true, value: 100 });
    expect(parseMoney('100.5', JPY).ok).toBe(false);
  });

  it('formats exactly', () => {
    expect(toMajorString(120050, INR)).toBe('1200.50');
    expect(toMajorString(5, INR)).toBe('0.05');
    expect(toMajorString(-5, INR)).toBe('-0.05');
    expect(toMajorString(7, JPY)).toBe('7');
    expect(formatMoney(12345678, INR)).toBe('₹1,23,456.78');
  });
});

/* ============================== allocation ============================== */

describe('rounding: splits always add up exactly (PS 4.3.5)', () => {
  it('₹100 / 3 → 33.34 + 33.33 + 33.33', () => {
    expect([...allocateEqual(10000, ['a', 'b', 'c']).values()]).toEqual([3334, 3333, 3333]);
  });
  it('₹1 / 3 → 34 + 33 + 33 paise', () => {
    expect([...allocateEqual(100, ['a', 'b', 'c']).values()]).toEqual([34, 33, 33]);
  });
  it('2 paise / 3 → 1 + 1 + 0', () => {
    expect([...allocateEqual(2, ['a', 'b', 'c']).values()]).toEqual([1, 1, 0]);
  });
  it('largest remainder for weights', () => {
    const m = allocateByWeights(100, [
      { memberId: 'a', weight: 3333 },
      { memberId: 'b', weight: 3333 },
      { memberId: 'c', weight: 3334 },
    ]);
    expect([...m.values()]).toEqual([33, 33, 34]);
  });
  it('payer absorbs the leftover paisa', () => {
    const ctx = trip([member('aman', 0), member('riya', 1), member('karan', 2)]);
    const r = resolveExpense(expense({ amount: 10000, paidBy: 'karan' }), ctx);
    expect(r.shares).toEqual([
      { memberId: 'karan', amount: 3334, overridden: false },
      { memberId: 'aman', amount: 3333, overridden: false },
      { memberId: 'riya', amount: 3333, overridden: false },
    ]);
  });
});

/* ============================== eligibility ============================== */

describe('late joiners & early leavers (PS 4.3.3, §5)', () => {
  const neha = member('neha', 3, at(4, '15:00'));

  it('date-only expenses: present at any moment of that day', () => {
    expect(eligibilityOf(neha, { occurredOn: day(3), occurredAt: null }, TZ)).toBe('not_yet_joined');
    expect(eligibilityOf(neha, { occurredOn: day(4), occurredAt: null }, TZ)).toBe('eligible');
    expect(eligibilityOf(neha, { occurredOn: day(6), occurredAt: null }, TZ)).toBe('eligible');
  });

  it('timed expenses compare exact instants', () => {
    expect(eligibilityOf(neha, { occurredOn: day(4), occurredAt: at(4, '10:00') }, TZ)).toBe('not_yet_joined');
    expect(eligibilityOf(neha, { occurredOn: day(4), occurredAt: at(4, '16:00') }, TZ)).toBe('eligible');
  });

  it('leaving at midnight excludes that whole day; leaving mid-day includes it', () => {
    const atMidnight = member('x', 0, at(1), at(5, '00:00'));
    expect(eligibilityOf(atMidnight, { occurredOn: day(4), occurredAt: null }, TZ)).toBe('eligible');
    expect(eligibilityOf(atMidnight, { occurredOn: day(5), occurredAt: null }, TZ)).toBe('already_left');

    const midDay = member('y', 0, at(1), at(5, '12:00'));
    expect(eligibilityOf(midDay, { occurredOn: day(5), occurredAt: null }, TZ)).toBe('eligible');
    expect(eligibilityOf(midDay, { occurredOn: day(5), occurredAt: at(5, '11:00') }, TZ)).toBe('eligible');
    expect(eligibilityOf(midDay, { occurredOn: day(5), occurredAt: at(5, '13:00') }, TZ)).toBe('already_left');
    expect(eligibilityOf(midDay, { occurredOn: day(6), occurredAt: null }, TZ)).toBe('already_left');
  });

  it('uses the trip time zone, not UTC', () => {
    // 20:00 UTC on Dec 3 is 01:30 IST on Dec 4
    expect(localDateOf('2026-12-03T20:00:00Z', TZ)).toBe(day(4));
    const late = member('z', 0, '2026-12-03T20:00:00Z');
    expect(eligibilityOf(late, { occurredOn: day(3), occurredAt: null }, TZ)).toBe('not_yet_joined');
  });

  it('"everyone" splits auto-exclude people not on the trip that day', () => {
    const ctx = trip([member('aman', 0), member('riya', 1), neha]);
    const before = resolveExpense(expense({ amount: 3000, paidBy: 'aman', occurredOn: day(2) }), ctx);
    expect(before.shares.map((s) => s.memberId)).toEqual(['aman', 'riya']);
    expect(before.excluded).toEqual([{ memberId: 'neha', reason: 'not_yet_joined' }]);
    expect(before.warnings).toEqual([]); // normal for "everyone" — not a warning

    const after = resolveExpense(expense({ amount: 3000, paidBy: 'aman', occurredOn: day(4) }), ctx);
    expect(after.shares.map((s) => s.memberId)).toEqual(['aman', 'riya', 'neha']);
  });

  it('admin override includes a late joiner in an earlier expense', () => {
    const ctx = trip([member('aman', 0), member('riya', 1), neha]);
    const e = expense({
      amount: 3000,
      paidBy: 'aman',
      occurredOn: day(2),
      scope: 'everyone',
      splits: [{ memberId: 'neha', value: null, includeOverride: true }],
    });
    const r = resolveExpense(e, ctx);
    expect(r.shares).toEqual([
      { memberId: 'aman', amount: 1000, overridden: false },
      { memberId: 'riya', amount: 1000, overridden: false },
      { memberId: 'neha', amount: 1000, overridden: true },
    ]);
  });

  it('retroactively marking someone as left re-splits later expenses', () => {
    const karanLeft = member('karan', 2, at(1), at(3, '00:00'));
    const ctx = trip([member('aman', 0), member('riya', 1), karanLeft]);
    const e = expense({ amount: 900, paidBy: 'aman', occurredOn: day(4), splits: sel('aman', 'riya', 'karan') });
    const r = resolveExpense(e, ctx);
    expect(r.shares.map((s) => [s.memberId, s.amount])).toEqual([['aman', 450], ['riya', 450]]);
    expect(r.warnings.map((w) => w.code)).toEqual(['EXCLUDED_ALREADY_LEFT']);
  });

  it('exact split invalidated by a retroactive leave is rebalanced and flagged', () => {
    const karanLeft = member('karan', 2, at(1), at(3, '00:00'));
    const ctx = trip([member('aman', 0), member('riya', 1), karanLeft]);
    const e = expense({
      amount: 1000,
      paidBy: 'aman',
      occurredOn: day(4),
      splitType: 'exact',
      splits: [
        { memberId: 'aman', value: 200, includeOverride: false },
        { memberId: 'riya', value: 600, includeOverride: false },
        { memberId: 'karan', value: 200, includeOverride: false },
      ],
    });
    const r = resolveExpense(e, ctx);
    expect(r.shares.reduce((s, x) => s + x.amount, 0)).toBe(1000);
    expect(r.shares.map((s) => [s.memberId, s.amount])).toEqual([['aman', 250], ['riya', 750]]);
    expect(r.warnings.map((w) => w.code)).toContain('SPLIT_REBALANCED');
  });

  it('if nobody in the split was present, the payer absorbs it (net zero)', () => {
    const ctx = trip([member('aman', 0), member('neha', 1, at(4))]);
    const e = expense({ amount: 500, paidBy: 'aman', occurredOn: day(2), splits: sel('neha') });
    const r = resolveExpense(e, ctx);
    expect(r.shares).toEqual([{ memberId: 'aman', amount: 500, overridden: false }]);
    expect(nets(ctx, [e])).toEqual({ aman: 0, neha: 0 });
  });
});

/* ========================== edge cases from §5 ========================== */

describe('PS §5 edge cases', () => {
  const ctx = trip([member('aman', 0), member('riya', 1), member('karan', 2), member('neha', 3)]);

  it('payer in the split: own share is never owed to themselves', () => {
    const e = expense({ amount: 240000, paidBy: 'riya', splits: sel('aman', 'riya', 'karan') });
    const b = computeBalances(ctx, [e]).balances.find((x) => x.memberId === 'riya')!;
    expect(b).toMatchObject({ paid: 240000, consumed: 80000, net: 160000 });
    expect(simplifyDebts(computeBalances(ctx, [e]).balances).every((t) => t.from !== t.to)).toBe(true);
  });

  it('payer not in the split', () => {
    const e = expense({ amount: 90000, paidBy: 'aman', splits: sel('riya', 'karan') });
    expect(nets(ctx, [e])).toEqual({ aman: 90000, riya: -45000, karan: -45000, neha: 0 });
  });

  it('split among only some people: others are unaffected', () => {
    const e = expense({ amount: 1000, paidBy: 'aman', splits: sel('aman', 'karan') });
    expect(nets(ctx, [e])).toEqual({ aman: 500, riya: 0, karan: -500, neha: 0 });
  });

  it('circular debts A→B→C→A cancel completely', () => {
    const es = [
      expense({ amount: 10000, paidBy: 'aman', splits: sel('riya') }),
      expense({ amount: 10000, paidBy: 'riya', splits: sel('karan') }),
      expense({ amount: 10000, paidBy: 'karan', splits: sel('aman') }),
    ];
    const sheet = computeBalances(ctx, es);
    expect(sheet.balances.every((b) => b.net === 0)).toBe(true);
    expect(simplifyDebts(sheet.balances)).toEqual([]);
    expect(countNaiveTransfers(sheet.resolved)).toBe(3);
  });

  it('uneven circular debts reduce to the minimum', () => {
    const es = [
      expense({ amount: 30000, paidBy: 'aman', splits: sel('riya') }),
      expense({ amount: 20000, paidBy: 'riya', splits: sel('karan') }),
      expense({ amount: 10000, paidBy: 'karan', splits: sel('aman') }),
    ];
    const t = simplifyDebts(computeBalances(ctx, es).balances);
    expect(t).toEqual([
      { from: 'riya', to: 'aman', amount: 10000 },
      { from: 'karan', to: 'aman', amount: 10000 },
    ]);
  });
});

/* ========================== debt simplification ========================== */

describe('simplifyDebts', () => {
  // Hidden structure: {P:+5, R:-3, S:-2} and {Q:+4, T:-4}
  const tricky = [
    { memberId: 'p', net: 500 },
    { memberId: 'q', net: 400 },
    { memberId: 'r', net: -300 },
    { memberId: 's', net: -200 },
    { memberId: 't', net: -400 },
  ];

  it('optimal beats greedy when hidden zero-sum groups exist', () => {
    expect(simplifyDebts(tricky, { strategy: 'greedy' })).toHaveLength(4);
    const best = simplifyDebts(tricky, { strategy: 'optimal' });
    expect(best).toHaveLength(3);
    expect(best).toEqual([
      { from: 'r', to: 'p', amount: 300 },
      { from: 's', to: 'p', amount: 200 },
      { from: 't', to: 'q', amount: 400 },
    ]);
    expect(simplifyDebts(tricky)).toEqual(best); // 'auto' picks optimal for small groups
  });

  it('rejects balances that do not sum to zero', () => {
    expect(() => simplifyDebts([{ memberId: 'a', net: 1 }])).toThrow();
  });

  it('handles all-zero and empty inputs', () => {
    expect(simplifyDebts([])).toEqual([]);
    expect(simplifyDebts([{ memberId: 'a', net: 0 }])).toEqual([]);
  });

  it('falls back to greedy for large groups and still settles everyone', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ memberId: `m${i}`, net: i < 20 ? 100 * (i + 1) : 0 }));
    const credit = many.reduce((s, m) => s + m.net, 0);
    many[29].net = -credit;
    many[28].net = 0;
    const t = simplifyDebts(many);
    expect(t.every((x) => x.from === 'm29')).toBe(true);
    expect(t).toHaveLength(20);
  });
});

/* ============================== validation ============================== */

describe('validateExpense (popups for user mistakes)', () => {
  const ctx = trip([member('aman', 0), member('riya', 1), member('neha', 2, at(4))]);
  const base = { amount: 3000, paidBy: 'aman', occurredOn: day(2) };
  const code = (r: ReturnType<typeof validateExpense>) => (r.ok ? 'OK' : r.error.code);

  it('accepts a normal expense', () => {
    expect(code(validateExpense(expense(base), ctx))).toBe('OK');
  });
  it('rejects zero / negative amounts', () => {
    expect(code(validateExpense(expense({ ...base, amount: 0 }), ctx))).toBe('INVALID_AMOUNT');
    expect(code(validateExpense(expense({ ...base, amount: -5 }), ctx))).toBe('INVALID_AMOUNT');
  });
  it('rejects selecting a late joiner for an earlier expense (unless admin overrides)', () => {
    const r = validateExpense(expense({ ...base, splits: sel('aman', 'neha') }), ctx);
    expect(code(r)).toBe('INELIGIBLE_PARTICIPANT');
    if (!r.ok) expect(r.error.message).toContain('Neha joined the trip after');

    const withOverride = expense({
      ...base,
      splits: [...sel('aman'), { memberId: 'neha', value: null, includeOverride: true }],
    });
    expect(code(validateExpense(withOverride, ctx, { actorIsAdmin: false }))).toBe('OVERRIDE_REQUIRES_ADMIN');
    expect(code(validateExpense(withOverride, ctx, { actorIsAdmin: true }))).toBe('OK');
  });
  it('rejects exact amounts that do not add up, explaining the difference', () => {
    const r = validateExpense(
      expense({
        ...base,
        splitType: 'exact',
        splits: [
          { memberId: 'aman', value: 1000, includeOverride: false },
          { memberId: 'riya', value: 1500, includeOverride: false },
        ],
      }),
      ctx,
    );
    expect(code(r)).toBe('EXACT_SUM_MISMATCH');
    if (!r.ok) {
      expect(r.error.details).toMatchObject({ sum: 2500, amount: 3000, diff: 500 });
      expect(r.error.message).toContain('₹5.00 less');
    }
  });
  it('rejects percentages that do not total 100%', () => {
    const r = validateExpense(
      expense({
        ...base,
        splitType: 'percent',
        splits: [
          { memberId: 'aman', value: 5000, includeOverride: false },
          { memberId: 'riya', value: 4000, includeOverride: false },
        ],
      }),
      ctx,
    );
    expect(code(r)).toBe('PERCENT_SUM_MISMATCH');
  });
  it('rejects invalid shares, empty selections, unknown people, duplicates and bad scope', () => {
    expect(code(validateExpense(expense({ ...base, splitType: 'shares', splits: [{ memberId: 'aman', value: 0, includeOverride: false }] }), ctx))).toBe('INVALID_SHARE_VALUE');
    expect(code(validateExpense(expense({ ...base, scope: 'selected', splits: [] }), ctx))).toBe('NO_PARTICIPANTS');
    expect(code(validateExpense(expense({ ...base, splits: sel('ghost') }), ctx))).toBe('UNKNOWN_MEMBER');
    expect(code(validateExpense(expense({ ...base, splits: sel('aman', 'aman') }), ctx))).toBe('DUPLICATE_MEMBER');
    expect(code(validateExpense(expense({ ...base, paidBy: 'ghost' }), ctx))).toBe('UNKNOWN_MEMBER');
    expect(code(validateExpense(expense({ ...base, splitType: 'exact', scope: 'everyone' }), ctx))).toBe('INVALID_SCOPE');
    expect(code(validateExpense(expense({ ...base, occurredOn: '2026-02-30' }), ctx))).toBe('INVALID_DATE');
  });
  it('rejects an "everyone" expense dated before anyone joined', () => {
    expect(code(validateExpense(expense({ ...base, occurredOn: '2026-11-01' }), ctx))).toBe('NO_ELIGIBLE_PARTICIPANTS');
  });
});

/* ======================= worked example (PS §9 style) ======================= */

describe('worked example: Rajasthan trip (illustrative sample from the PS)', () => {
  const ctx = trip([
    member('aman', 0),
    member('riya', 1),
    member('karan', 2),
    member('neha', 3, at(4, '11:00')), // joins on Day 4 via link
  ]);
  const hotel = expense({ id: 'hotel', title: 'Jaipur hotel', amount: 900000, paidBy: 'aman', category: 'stay', occurredOn: day(1), isFixed: true, splits: sel('aman', 'riya', 'karan') });
  const dinner = expense({ id: 'dinner', title: 'Dinner in Jaipur', amount: 240000, paidBy: 'riya', category: 'food', occurredOn: day(2) });
  const scooter = expense({ id: 'scooter', title: 'Scooter rental', amount: 120000, paidBy: 'karan', category: 'transport', occurredOn: day(4) });
  const all = [hotel, dinner, scooter];

  it('Neha is not charged for the Day-2 dinner or the hotel, only the scooter', () => {
    const b = computeBalances(ctx, all).balances;
    expect(b.map((x) => [x.memberId, x.paid, x.consumed, x.net])).toEqual([
      ['aman', 900000, 410000, 490000],
      ['riya', 240000, 410000, -170000],
      ['karan', 120000, 410000, -290000],
      ['neha', 0, 30000, -30000],
    ]);
  });

  it('settles with the minimum number of payments', () => {
    const r = buildTripReport(ctx, all);
    expect(r.total).toBe(1260000);
    expect(r.settlement).toEqual([
      { from: 'riya', to: 'aman', amount: 170000 },
      { from: 'karan', to: 'aman', amount: 290000 },
      { from: 'neha', to: 'aman', amount: 30000 },
    ]);
    expect(r.byCategory.filter((c) => c.amount > 0)).toEqual([
      { category: 'stay', amount: 900000 },
      { category: 'food', amount: 240000 },
      { category: 'transport', amount: 120000 },
    ]);
    expect(r.byDay.map((d) => [d.day, d.amount])).toEqual([[1, 900000], [2, 240000], [4, 120000]]);
  });

  it('balances "at any point": as of Day 3 the scooter is not yet counted', () => {
    const sheet = computeBalances(ctx, all, [], { asOf: day(3) });
    expect(sheet.total).toBe(1140000);
    expect(sheet.balances.find((b) => b.memberId === 'neha')!.net).toBe(0);
  });

  it('timeline ends at the same balances as computeBalances', () => {
    const tl = balanceTimeline(ctx, all);
    expect(tl[0].day).toBe(1);
    expect(tl.at(-1)!.nets).toEqual(nets(ctx, all));
    expect(tl.find((p) => p.day === 3)!.nets.neha).toBe(0);
  });

  it('recorded payments reduce the remaining settlement', () => {
    const paid = [{ id: 'p1', from: 'karan', to: 'aman', amount: 290000, paidOn: day(6) }];
    const r = buildTripReport(ctx, all, paid);
    expect(r.settlement).toEqual([
      { from: 'riya', to: 'aman', amount: 170000 },
      { from: 'neha', to: 'aman', amount: 30000 },
    ]);
  });

  it('explains each balance line by line', () => {
    const lines = memberLedger('neha', computeBalances(ctx, all));
    expect(lines.map((l) => [l.expenseId, l.share, l.excludedReason])).toEqual([
      ['dinner', 0, 'not_yet_joined'],
      ['scooter', 30000, null],
    ]);
  });

  it('day numbers', () => {
    expect(tripDayNumber(day(1), ctx)).toBe(1);
    expect(tripDayNumber('2026-11-30', ctx)).toBe(0);
  });
});

describe('Same-day time-of-day join/leave rules & timezone conversion', () => {
  it('excludes a member who left at 6:00 AM from a 9:00 AM expense on the same day, while including them at 5:30 AM', async () => {
    const { zonedDateTimeToIso, isoToZonedDateTime } = await import('@/lib/utils');
    const tz = 'Asia/Kolkata';

    const startJoin = zonedDateTimeToIso('2026-12-07', '00:00', tz);
    const left6am = zonedDateTimeToIso('2026-12-07', '06:00', tz);
    const joined2pm = zonedDateTimeToIso('2026-12-07', '14:00', tz);

    expect(isoToZonedDateTime(left6am, tz)).toMatchObject({
      date: '2026-12-07',
      time: '06:00',
    });

    const timedCtx: TripContext = {
      startDate: '2026-12-07',
      endDate: '2026-12-12',
      timeZone: tz,
      currency: INR,
      members: [
        { id: 'aman', name: 'Aman', joinedAt: startJoin, leftAt: null, order: 0 },
        { id: 'rohan', name: 'Rohan', joinedAt: startJoin, leftAt: left6am, order: 1 },
        { id: 'neha', name: 'Neha', joinedAt: joined2pm, leftAt: null, order: 2 },
      ],
    };

    // 5:30 AM breakfast: Aman + Rohan active (Neha joins at 2 PM)
    const breakfast: ExpenseInput = {
      id: 'bfast',
      title: 'Early Highway Tea',
      amount: 20000,
      category: 'food',
      occurredOn: '2026-12-07',
      occurredAt: zonedDateTimeToIso('2026-12-07', '05:30', tz),
      paidBy: 'aman',
      splitType: 'equal',
      scope: 'everyone',
      splits: [],
      isFixed: false,
      stopId: null,
    };

    // 9:00 AM cab: Rohan already left at 6:00 AM, Neha hasn't joined yet -> only Aman!
    const morningCab: ExpenseInput = {
      id: 'cab9am',
      title: '9 AM Local Cab',
      amount: 30000,
      category: 'transport',
      occurredOn: '2026-12-07',
      occurredAt: zonedDateTimeToIso('2026-12-07', '09:00', tz),
      paidBy: 'aman',
      splitType: 'equal',
      scope: 'everyone',
      splits: [],
      isFixed: false,
      stopId: null,
    };

    // 3:00 PM lunch: Rohan left at 6 AM (excluded), Neha joined at 2 PM (included!) -> Aman + Neha
    const afternoonLunch: ExpenseInput = {
      id: 'lunch3pm',
      title: '3 PM Lunch',
      amount: 60000,
      category: 'food',
      occurredOn: '2026-12-07',
      occurredAt: zonedDateTimeToIso('2026-12-07', '15:00', tz),
      paidBy: 'aman',
      splitType: 'equal',
      scope: 'everyone',
      splits: [],
      isFixed: false,
      stopId: null,
    };

    const r1 = resolveExpense(breakfast, timedCtx);
    expect(r1.shares.map((s) => [s.memberId, s.amount])).toEqual([
      ['aman', 10000],
      ['rohan', 10000],
    ]);
    expect(r1.excluded).toEqual([{ memberId: 'neha', reason: 'not_yet_joined' }]);

    const r2 = resolveExpense(morningCab, timedCtx);
    expect(r2.shares.map((s) => [s.memberId, s.amount])).toEqual([['aman', 30000]]);
    expect(r2.excluded).toEqual([
      { memberId: 'rohan', reason: 'already_left' },
      { memberId: 'neha', reason: 'not_yet_joined' },
    ]);

    const r3 = resolveExpense(afternoonLunch, timedCtx);
    expect(r3.shares.map((s) => [s.memberId, s.amount])).toEqual([
      ['aman', 30000],
      ['neha', 30000],
    ]);
    expect(r3.excluded).toEqual([{ memberId: 'rohan', reason: 'already_left' }]);
  });
});

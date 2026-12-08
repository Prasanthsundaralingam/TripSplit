import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  allocateEqual,
  buildTripReport,
  computeBalances,
  eligibilityOf,
  simplifyDebts,
  type ExpenseInput,
  type MemberInput,
  type SplitType,
  type TripContext,
} from '@/lib/settlement';

/**
 * Property-based tests: thousands of random trips must ALWAYS satisfy the
 * money invariants, no matter how weird the data.
 */

const sum = (xs: Iterable<number>) => [...xs].reduce((s, x) => s + x, 0);
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
const at = (n: number, h: number) => `${day(n)}T${String(h).padStart(2, '0')}:00:00+05:30`;

describe('allocation invariants', () => {
  it('allocateEqual: Σ = total and max − min ≤ 1', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000_000_000 }), fc.integer({ min: 1, max: 40 }), (total, n) => {
        const ids = Array.from({ length: n }, (_, i) => `m${i}`);
        const v = [...allocateEqual(total, ids).values()];
        expect(sum(v)).toBe(total);
        expect(Math.max(...v) - Math.min(...v)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 2000 },
    );
  });

  it('allocateByWeights: Σ = total and each share within 1 unit of its exact quota', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000_000_000 }),
        fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 30 }).filter((w) => sum(w) > 0),
        (total, weights) => {
          const m = allocateByWeights(total, weights.map((weight, i) => ({ memberId: `m${i}`, weight })));
          const v = [...m.values()];
          expect(sum(v)).toBe(total);
          const W = BigInt(sum(weights));
          weights.forEach((w, i) => {
            const floor = (BigInt(total) * BigInt(w)) / W;
            expect(BigInt(v[i]) - floor >= 0n && BigInt(v[i]) - floor <= 1n).toBe(true);
          });
        },
      ),
      { numRuns: 2000 },
    );
  });
});

/* ------------------------- random trip generator ------------------------- */

const memberArb = fc
  .record({
    joinDay: fc.integer({ min: 1, max: 6 }),
    joinHour: fc.integer({ min: 0, max: 23 }),
    leaves: fc.boolean(),
    stay: fc.integer({ min: 1, max: 6 }),
    leaveHour: fc.integer({ min: 0, max: 23 }),
  })
  .map(({ joinDay, joinHour, leaves, stay, leaveHour }) => ({
    joinedAt: at(joinDay, joinHour),
    leftAt: leaves ? at(Math.min(joinDay + stay, 9), leaveHour) : null,
  }));

const tripArb = fc
  .array(memberArb, { minLength: 2, maxLength: 9 })
  .chain((raw) => {
    const members: MemberInput[] = raw.map((r, i) => ({
      id: `m${i}`,
      name: `M${i}`,
      order: i,
      joinedAt: r.joinedAt,
      leftAt: r.leftAt && Date.parse(r.leftAt) > Date.parse(r.joinedAt) ? r.leftAt : null,
    }));
    const n = members.length;
    const expenseArb = fc
      .record({
        amount: fc.integer({ min: 1, max: 5_000_000 }),
        payer: fc.integer({ min: 0, max: n - 1 }),
        day: fc.integer({ min: 1, max: 8 }),
        timed: fc.option(fc.integer({ min: 0, max: 23 }), { nil: null }),
        type: fc.constantFrom<SplitType>('equal', 'exact', 'shares', 'percent'),
        everyone: fc.boolean(),
        picks: fc.uniqueArray(fc.integer({ min: 0, max: n - 1 }), { minLength: 1, maxLength: n }),
        weights: fc.array(fc.integer({ min: 1, max: 50 }), { minLength: n, maxLength: n }),
        overrides: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      })
      .map((r, ) => r);
    return fc.tuple(fc.constant(members), fc.array(expenseArb, { minLength: 0, maxLength: 25 }));
  })
  .map(([members, rawExpenses]) => {
    const ctx: TripContext = {
      timeZone: 'Asia/Kolkata',
      startDate: day(1),
      endDate: day(6),
      currency: { code: 'INR', exponent: 2 },
      members,
    };
    const expenses: ExpenseInput[] = rawExpenses.map((r, i) => {
      const picked = r.picks.map((p) => members[p].id);
      let splits: ExpenseInput['splits'];
      if (r.type === 'equal') {
        splits = picked.map((memberId, j) => ({ memberId, value: null, includeOverride: r.overrides[j] }));
      } else if (r.type === 'exact') {
        const alloc = allocateByWeights(r.amount, picked.map((memberId, j) => ({ memberId, weight: r.weights[j] })));
        splits = picked.map((memberId, j) => ({ memberId, value: alloc.get(memberId)!, includeOverride: r.overrides[j] }));
      } else if (r.type === 'percent') {
        const alloc = allocateByWeights(10_000, picked.map((memberId, j) => ({ memberId, weight: r.weights[j] })));
        splits = picked.map((memberId, j) => ({ memberId, value: alloc.get(memberId)!, includeOverride: r.overrides[j] }));
      } else {
        splits = picked.map((memberId, j) => ({ memberId, value: r.weights[j], includeOverride: r.overrides[j] }));
      }
      const everyone = r.type === 'equal' && r.everyone;
      return {
        id: `e${String(i).padStart(3, '0')}`,
        title: `E${i}`,
        amount: r.amount,
        category: 'other',
        occurredOn: day(r.day),
        occurredAt: r.timed === null ? null : at(r.day, r.timed),
        paidBy: members[r.payer].id,
        splitType: r.type,
        scope: everyone ? 'everyone' : 'selected',
        splits: everyone ? splits.filter((s) => s.includeOverride) : splits,
        isFixed: false,
        stopId: null,
      };
    });
    return { ctx, expenses };
  });

describe('random trips: money invariants always hold', () => {
  it('Σ shares = amount, Σ net = 0, settlement clears everything, minimal & no self-payments', () => {
    fc.assert(
      fc.property(tripArb, ({ ctx, expenses }) => {
        const sheet = computeBalances(ctx, expenses);
        for (const r of sheet.resolved) {
          expect(sum(r.shares.map((s) => s.amount))).toBe(r.expense.amount);
          // late joiners / leavers are never charged without an admin override
          for (const s of r.shares) {
            const m = ctx.members.find((x) => x.id === s.memberId)!;
            const e = eligibilityOf(m, r.expense, ctx.timeZone);
            if (e !== 'eligible') {
              const isPayerFallback = r.warnings.some((w) => w.code === 'NO_ELIGIBLE_PARTICIPANTS');
              expect(s.overridden || isPayerFallback).toBe(true);
            }
          }
        }
        expect(sum(sheet.balances.map((b) => b.net))).toBe(0);

        const transfers = simplifyDebts(sheet.balances);
        const greedy = simplifyDebts(sheet.balances, { strategy: 'greedy' });
        const after = new Map(sheet.balances.map((b) => [b.memberId, b.net]));
        for (const t of transfers) {
          expect(t.from).not.toBe(t.to);
          expect(t.amount).toBeGreaterThan(0);
          after.set(t.from, after.get(t.from)! + t.amount);
          after.set(t.to, after.get(t.to)! - t.amount);
        }
        expect([...after.values()].every((v) => v === 0)).toBe(true);
        const nonZero = sheet.balances.filter((b) => b.net !== 0).length;
        expect(transfers.length).toBeLessThanOrEqual(Math.max(0, nonZero - 1));
        expect(transfers.length).toBeLessThanOrEqual(greedy.length);
      }),
      { numRuns: 1500 },
    );
  });

  it('is deterministic: shuffling expense order never changes the report', () => {
    fc.assert(
      fc.property(tripArb, fc.integer(), ({ ctx, expenses }, seed) => {
        const shuffled = [...expenses];
        let s = seed >>> 0;
        for (let i = shuffled.length - 1; i > 0; i--) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const j = s % (i + 1);
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        expect(buildTripReport(ctx, shuffled)).toEqual(buildTripReport(ctx, expenses));
      }),
      { numRuns: 500 },
    );
  });
});

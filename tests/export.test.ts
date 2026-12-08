import { describe, expect, it } from 'vitest';
import {
  buildExpensesCsv,
  buildUpiLink,
  buildWhatsAppSummary,
  escapeCsvCell,
} from '@/lib/export';
import { buildTripReport, computeBalances, type CurrencySpec, type TripContext } from '@/lib/settlement';
import { estimateLeg, formatDurationMinutes, haversineKm, lookupKnownPlace } from '@/lib/travel';

const INR: CurrencySpec = { code: 'INR', exponent: 2 };

describe('export & travel helpers', () => {
  const ctx: TripContext = {
    timeZone: 'Asia/Kolkata',
    startDate: '2026-12-01',
    endDate: '2026-12-06',
    currency: INR,
    members: [
      { id: 'aman', name: 'Aman', order: 0, joinedAt: '2026-12-01T08:00:00+05:30', leftAt: null },
      { id: 'riya', name: 'Riya', order: 1, joinedAt: '2026-12-01T08:00:00+05:30', leftAt: null },
      { id: 'neha', name: 'Neha', order: 2, joinedAt: '2026-12-04T11:00:00+05:30', leftAt: null },
    ],
  };

  const expenses = [
    {
      id: 'e1',
      title: 'Hotel, "Lake View"',
      amount: 600000,
      category: 'stay' as const,
      occurredOn: '2026-12-01',
      occurredAt: null,
      paidBy: 'aman',
      splitType: 'equal' as const,
      scope: 'everyone' as const,
      splits: [],
      isFixed: true,
      stopId: 's1',
    },
    {
      id: 'e2',
      title: 'Scooter rental',
      amount: 90000,
      category: 'transport' as const,
      occurredOn: '2026-12-04',
      occurredAt: null,
      paidBy: 'riya',
      splitType: 'equal' as const,
      scope: 'everyone' as const,
      splits: [],
      isFixed: false,
      stopId: null,
    },
  ];

  const memberNames = new Map([
    ['aman', 'Aman'],
    ['riya', 'Riya'],
    ['neha', 'Neha'],
  ]);

  it('escapes CSV cells and neutralizes spreadsheet formula injection', () => {
    expect(escapeCsvCell('Hotel, "Lake View"')).toBe('"Hotel, ""Lake View"""');
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('-120.50')).toBe('-120.50'); // negative numbers preserved
  });

  it('builds a complete audit CSV with exact member shares', () => {
    const sheet = computeBalances(ctx, expenses);
    const csv = buildExpensesCsv(sheet.resolved, ['aman', 'riya', 'neha'], {
      tripName: 'Rajasthan Trip',
      startDate: ctx.startDate,
      endDate: ctx.endDate,
      currency: INR,
      memberNames,
      stopNames: new Map([['s1', 'Jaipur']]),
    });
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Aman Share (INR),Riya Share (INR),Neha Share (INR)');
    // Hotel: Aman 3000, Riya 3000, Neha 0 (late joiner!)
    expect(lines[1]).toContain('3000.00,3000.00,0.00');
    // Scooter on Day 4: 300 each
    expect(lines[2]).toContain('300.00,300.00,300.00');
  });

  it('builds a WhatsApp settlement summary', () => {
    const report = buildTripReport(ctx, expenses);
    const text = buildWhatsAppSummary(report, {
      tripName: 'Rajasthan Trip',
      startDate: ctx.startDate,
      endDate: ctx.endDate,
      currency: INR,
      routeSummary: 'Delhi → Jaipur → Udaipur',
      memberNames,
    });
    expect(text).toContain('*Rajasthan Trip — TripSplit Summary*');
    expect(text).toContain('Delhi → Jaipur → Udaipur');
    expect(text).toContain('*Riya* → *Aman*');
    expect(text).toContain('*Neha* → *Aman*');
  });

  it('builds valid UPI links only for INR and valid VPAs', () => {
    const link = buildUpiLink({
      payeeUpiId: 'aman@okicici',
      payeeName: 'Aman Sharma',
      amount: 290000,
      currency: INR,
      tripName: 'Rajasthan Trip',
    });
    expect(link).toContain('upi://pay?');
    expect(link).toContain('pa=aman%40okicici');
    expect(link).toContain('am=2900.00');
    expect(
      buildUpiLink({
        payeeUpiId: 'not-a-vpa',
        payeeName: 'Aman',
        amount: 100,
        currency: INR,
        tripName: 'Trip',
      }),
    ).toBeNull();
  });

  it('computes deterministic distances, travel times, and offline city lookup', () => {
    const delhi = lookupKnownPlace('Delhi')!;
    const jaipur = lookupKnownPlace('jaipur')!;
    expect(delhi).not.toBeNull();
    expect(jaipur).not.toBeNull();
    const km = haversineKm(delhi, jaipur);
    expect(km).toBeGreaterThan(220);
    expect(km).toBeLessThan(260);
    const trainLeg = estimateLeg(delhi, jaipur, 'train');
    expect(trainLeg.durationMinutes).toBeGreaterThan(200);
    expect(formatDurationMinutes(125)).toBe('2h 5m');
  });
});

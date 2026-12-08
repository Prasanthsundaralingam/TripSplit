'use client';

import { useSyncExternalStore } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatMoney, type CurrencySpec, type TripReport } from '@/lib/settlement';
import { CATEGORY_META } from '@/lib/utils';
import { Card } from '@/components/ui/Primitives';

const emptySubscribe = () => () => {};

export function ReportCharts({
  report,
  currency,
  memberNames,
}: {
  report: TripReport;
  currency: CurrencySpec;
  memberNames: ReadonlyMap<string, string>;
}) {
  // Hydration-safe browser check without setState-in-effect
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const divisor = 10 ** currency.exponent;
  const toMajorNum = (minor: number) => minor / divisor;
  const fmtMinor = (minor: number) => formatMoney(minor, currency);

  const categoryData = report.byCategory
    .filter((c) => c.amount > 0)
    .map((c) => ({
      name: CATEGORY_META[c.category].label,
      minor: c.amount,
      value: toMajorNum(c.amount),
      color: CATEGORY_META[c.category].color,
    }));

  const dayData = report.byDay.map((d) => ({
    label: d.day >= 1 ? `Day ${d.day}` : d.date,
    date: d.date,
    minor: d.amount,
    amount: toMajorNum(d.amount),
  }));

  const memberCompareData = report.perMember.map((m) => ({
    name: memberNames.get(m.memberId) ?? m.memberId,
    Paid: toMajorNum(m.paid),
    Consumed: toMajorNum(m.consumed),
    paidMinor: m.paid,
    consumedMinor: m.consumed,
  }));

  if (!mounted) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="h-72 p-5" />
        <Card className="h-72 p-5" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Category-wise Breakdown (PS 4.5.2) */}
        <Card className="p-5">
          <h3 className="text-sm font-bold text-foreground">Category-Wise Spend Breakdown</h3>
          {categoryData.length === 0 ? (
            <p className="mt-8 text-center text-xs text-muted-foreground">No expenses yet.</p>
          ) : (
            <>
              <div className="mt-2 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={80}
                      paddingAngle={3}
                    >
                      {categoryData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(_val, _name, item) =>
                        fmtMinor(Number((item?.payload as { minor?: number })?.minor ?? 0))
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                {categoryData.map((c) => {
                  const pct =
                    report.total > 0 ? Math.round((c.minor / report.total) * 100) : 0;
                  return (
                    <div key={c.name} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 truncate">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: c.color }}
                        />
                        <span className="truncate">{c.name}</span>
                      </span>
                      <span className="font-mono font-semibold">
                        {fmtMinor(c.minor)} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </Card>

        {/* Day-wise Spending Trend (PS 4.5.3) */}
        <Card className="p-5">
          <h3 className="text-sm font-bold text-foreground">Day-Wise Spending Trend</h3>
          {dayData.length === 0 ? (
            <p className="mt-8 text-center text-xs text-muted-foreground">No daily data yet.</p>
          ) : (
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dayData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(_val, _name, item) =>
                      fmtMinor(Number((item?.payload as { minor?: number })?.minor ?? 0))
                    }
                  />
                  <Bar dataKey="amount" name="Daily Spend" fill="#4F46E5" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Who Paid vs. Who Actually Consumed (PS 4.5.4) */}
      <Card className="p-5">
        <h3 className="text-sm font-bold text-foreground">
          Who Paid vs. Actual Consumed Share (Fairness Proof)
        </h3>
        <p className="text-xs text-muted-foreground">
          Compares out-of-pocket spend paid by each member against their fair share of expenses
          during their active trip window.
        </p>
        <div className="mt-4 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={memberCompareData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
              <XAxis dataKey="name" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip
                formatter={(value, name) => [
                  `${currency.code} ${Number(value).toFixed(currency.exponent)}`,
                  String(name),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Paid" name="Paid Out of Pocket" fill="#0D9488" radius={[6, 6, 0, 0]} />
              <Bar
                dataKey="Consumed"
                name="Actual Consumed Share"
                fill="#EA580C"
                radius={[6, 6, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}

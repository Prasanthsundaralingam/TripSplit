/**
 * Pure export & payment link formatters.
 *
 * Uses ONLY pre-computed integer Minor outputs from `lib/settlement.ts` —
 * never performs money division or floating-point arithmetic.
 */
import {
  formatMoney,
  toMajorString,
  type CurrencySpec,
  type MemberId,
  type Minor,
  type ResolvedExpense,
  type Transfer,
  type TripReport,
} from '@/lib/settlement';
import { CATEGORY_META } from '@/lib/utils';

export interface ExportTripMeta {
  tripName: string;
  startDate: string;
  endDate: string;
  currency: CurrencySpec;
  routeSummary?: string; // e.g. 'Delhi → Jaipur → Ajmer → Pushkar → Udaipur'
  memberNames: ReadonlyMap<MemberId, string>;
  stopNames?: ReadonlyMap<string, string>;
}

/** Escape a single cell per RFC 4180 + neutralize spreadsheet formula injection (=, +, -, @). */
export function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function csvRow(cells: readonly (string | number | null | undefined)[]): string {
  return cells.map(escapeCsvCell).join(',');
}

/**
 * Build a complete CSV of all resolved expenses with per-member share columns
 * so anyone opening it in Excel / Google Sheets can audit every single paisa.
 */
export function buildExpensesCsv(
  resolved: readonly ResolvedExpense[],
  memberOrder: readonly MemberId[],
  meta: ExportTripMeta,
): string {
  const nameOf = (id: MemberId) => meta.memberNames.get(id) ?? id;
  const header = [
    'Date',
    'Title',
    'Category',
    'Fixed Cost',
    'Stop',
    `Amount (${meta.currency.code})`,
    'Paid By',
    'Split Type',
    ...memberOrder.map((id) => `${nameOf(id)} Share (${meta.currency.code})`),
  ];

  const lines = [csvRow(header)];
  for (const r of resolved) {
    const e = r.expense;
    const shareMap = new Map(r.shares.map((s) => [s.memberId, s.amount]));
    const stopName = e.stopId ? (meta.stopNames?.get(e.stopId) ?? '') : '';
    lines.push(
      csvRow([
        e.occurredOn,
        e.title,
        CATEGORY_META[e.category]?.label ?? e.category,
        e.isFixed ? 'Yes' : 'No',
        stopName,
        toMajorString(e.amount, meta.currency),
        nameOf(e.paidBy),
        e.splitType,
        ...memberOrder.map((id) => toMajorString(shareMap.get(id) ?? 0, meta.currency)),
      ]),
    );
  }
  return lines.join('\r\n');
}

/**
 * Build a clean, copy-paste-ready WhatsApp settlement summary.
 */
export function buildWhatsAppSummary(report: TripReport, meta: ExportTripMeta): string {
  const nameOf = (id: MemberId) => meta.memberNames.get(id) ?? id;
  const fmt = (m: Minor) => formatMoney(m, meta.currency);
  const lines: string[] = [];

  lines.push(`*${meta.tripName} — TripSplit Summary*`);
  lines.push(`${meta.startDate} to ${meta.endDate}`);
  if (meta.routeSummary) {
    lines.push(`Route: ${meta.routeSummary}`);
  }
  lines.push('');
  lines.push(`*Total Trip Spend:* ${fmt(report.total)}`);
  lines.push('');

  lines.push('*Per-Person Breakdown (Paid vs. Share):*');
  for (const row of report.perMember) {
    const netLabel =
      row.net > 0
        ? `gets back ${fmt(row.net)}`
        : row.net < 0
          ? `owes ${fmt(-row.net)}`
          : 'settled';
    lines.push(`• ${nameOf(row.memberId)}: paid ${fmt(row.paid)} | share ${fmt(row.consumed)} (${netLabel})`);
  }
  lines.push('');

  if (report.settlement.length === 0) {
    lines.push('*Final Settlement:* All settled up! 🎉');
  } else {
    const saved =
      report.naiveTransferCount > report.settlement.length
        ? ` (simplified from ${report.naiveTransferCount} to ${report.settlement.length} payments)`
        : '';
    lines.push(`*Final Settlement${saved}:*`);
    for (const t of report.settlement) {
      lines.push(`• *${nameOf(t.from)}* → *${nameOf(t.to)}*: ${fmt(t.amount)}`);
    }
  }

  return lines.join('\n');
}

/**
 * Build a standard NPCI UPI payment deep-link (`upi://pay?...`) for an INR transfer.
 * Returns null if no valid UPI ID is set or currency is not INR.
 */
export function buildUpiLink(params: {
  payeeUpiId: string | null | undefined;
  payeeName: string;
  amount: Minor;
  currency: CurrencySpec;
  tripName: string;
}): string | null {
  const vpa = params.payeeUpiId?.trim();
  if (!vpa || params.currency.code !== 'INR' || params.amount <= 0) return null;
  if (!/^[A-Za-z0-9._-]{2,255}@[A-Za-z]{2,64}$/.test(vpa)) return null;

  const qs = new URLSearchParams({
    pa: vpa,
    pn: params.payeeName.trim().slice(0, 50),
    am: toMajorString(params.amount, params.currency),
    cu: 'INR',
    tn: `TripSplit: ${params.tripName}`.slice(0, 80),
  });
  return `upi://pay?${qs.toString()}`;
}

export function formatTransferLabel(
  transfer: Transfer,
  memberNames: ReadonlyMap<MemberId, string>,
  currency: CurrencySpec,
): string {
  const from = memberNames.get(transfer.from) ?? transfer.from;
  const to = memberNames.get(transfer.to) ?? transfer.to;
  return `${from} pays ${to} ${formatMoney(transfer.amount, currency)}`;
}

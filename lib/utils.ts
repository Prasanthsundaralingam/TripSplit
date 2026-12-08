import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { CurrencySpec, ExpenseCategory } from '@/lib/settlement';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Generate a v4 UUID in browser or Node without external dependencies. */
export function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const SUPPORTED_CURRENCIES: readonly (CurrencySpec & { label: string; symbol: string })[] = [
  { code: 'INR', exponent: 2, symbol: '₹', label: 'INR (₹) — Indian Rupee' },
  { code: 'USD', exponent: 2, symbol: '$', label: 'USD ($) — US Dollar' },
  { code: 'EUR', exponent: 2, symbol: '€', label: 'EUR (€) — Euro' },
  { code: 'GBP', exponent: 2, symbol: '£', label: 'GBP (£) — British Pound' },
  { code: 'JPY', exponent: 0, symbol: '¥', label: 'JPY (¥) — Japanese Yen' },
  { code: 'AED', exponent: 2, symbol: 'AED', label: 'AED — UAE Dirham' },
  { code: 'SGD', exponent: 2, symbol: 'S$', label: 'SGD (S$) — Singapore Dollar' },
  { code: 'THB', exponent: 2, symbol: '฿', label: 'THB (฿) — Thai Baht' },
] as const;

export function getCurrencySpec(code: string, exponent?: number): CurrencySpec {
  const found = SUPPORTED_CURRENCIES.find((c) => c.code === code.toUpperCase());
  if (found) return { code: found.code, exponent: found.exponent };
  const exp = exponent === 0 || exponent === 3 ? exponent : 2;
  return { code: code.toUpperCase(), exponent: exp };
}

export const MEMBER_AVATAR_COLORS = [
  '#4F46E5', // indigo
  '#0D9488', // teal
  '#EA580C', // orange
  '#DB2777', // pink
  '#7C3AED', // violet
  '#0284C7', // sky
  '#16A34A', // green
  '#D97706', // amber
] as const;

export function pickMemberColor(index: number): string {
  return MEMBER_AVATAR_COLORS[Math.abs(index) % MEMBER_AVATAR_COLORS.length];
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const CATEGORY_META: Record<
  ExpenseCategory,
  { label: string; color: string; bgClass: string; textClass: string }
> = {
  stay: {
    label: 'Stay',
    color: '#4F46E5',
    bgClass: 'bg-indigo-500/10 dark:bg-indigo-400/15',
    textClass: 'text-indigo-700 dark:text-indigo-300',
  },
  food: {
    label: 'Food & Drinks',
    color: '#EA580C',
    bgClass: 'bg-orange-500/10 dark:bg-orange-400/15',
    textClass: 'text-orange-700 dark:text-orange-300',
  },
  transport: {
    label: 'Transport',
    color: '#0284C7',
    bgClass: 'bg-sky-500/10 dark:bg-sky-400/15',
    textClass: 'text-sky-700 dark:text-sky-300',
  },
  activities: {
    label: 'Activities',
    color: '#0D9488',
    bgClass: 'bg-teal-500/10 dark:bg-teal-400/15',
    textClass: 'text-teal-700 dark:text-teal-300',
  },
  shopping: {
    label: 'Shopping',
    color: '#DB2777',
    bgClass: 'bg-pink-500/10 dark:bg-pink-400/15',
    textClass: 'text-pink-700 dark:text-pink-300',
  },
  other: {
    label: 'Other',
    color: '#64748B',
    bgClass: 'bg-slate-500/10 dark:bg-slate-400/15',
    textClass: 'text-slate-700 dark:text-slate-300',
  },
};

export { zonedDateTimeToIso, isoToZonedDateTime } from '@/lib/timezone';

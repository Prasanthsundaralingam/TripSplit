'use client';

import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn, initialsOf } from '@/lib/utils';

/* =============================== Button =============================== */

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-indigo-600 text-white hover:bg-indigo-700 active:bg-indigo-800 shadow-sm disabled:bg-indigo-400',
  secondary:
    'bg-teal-600 text-white hover:bg-teal-700 active:bg-teal-800 shadow-sm disabled:bg-teal-400',
  outline:
    'border border-border bg-surface text-foreground hover:bg-surface-muted active:bg-slate-200/60 dark:active:bg-slate-800',
  ghost:
    'text-foreground hover:bg-surface-muted active:bg-slate-200/60 dark:active:bg-slate-800',
  danger:
    'bg-red-600 text-white hover:bg-red-700 active:bg-red-800 shadow-sm disabled:bg-red-400',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-12 px-5 text-base rounded-xl gap-2.5',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({
  className,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-medium transition-colors cursor-pointer select-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
        'disabled:opacity-60 disabled:cursor-not-allowed',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
      {children}
    </button>
  );
}

/* =============================== Card =============================== */

export function Card({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-border bg-surface shadow-xs',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/* =============================== Badge =============================== */

type BadgeTone = 'neutral' | 'indigo' | 'teal' | 'amber' | 'red' | 'green';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
  indigo: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
  teal: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  amber: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  red: 'bg-red-500/12 text-red-700 dark:text-red-300',
  green: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
};

export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium',
        badgeTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* =============================== Avatar =============================== */

export function Avatar({
  name,
  color = '#4F46E5',
  avatarUrl,
  size = 'md',
  online = false,
  inactive = false,
  className,
}: {
  name: string;
  color?: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  online?: boolean;
  inactive?: boolean;
  className?: string;
}) {
  const dims =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'sm'
        ? 'h-8 w-8 text-xs'
        : size === 'lg'
          ? 'h-11 w-11 text-sm'
          : 'h-9 w-9 text-xs';

  return (
    <div
      className={cn('relative inline-flex shrink-0', inactive && 'opacity-50 grayscale', className)}
      title={online ? `${name} (Online now)` : name}
    >
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={name}
          className={cn('rounded-full object-cover ring-2 ring-surface', dims)}
        />
      ) : (
        <div
          className={cn(
            'inline-flex items-center justify-center rounded-full font-semibold text-white ring-2 ring-surface',
            dims,
          )}
          style={{ backgroundColor: color }}
        >
          {initialsOf(name)}
        </div>
      )}
      {online && (
        <span
          aria-label="Online now"
          className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-surface"
        />
      )}
    </div>
  );
}

/* =============================== Skeleton =============================== */

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800/80',
        className,
      )}
    />
  );
}

/* =============================== EmptyState =============================== */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-surface/60 px-6 py-12 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

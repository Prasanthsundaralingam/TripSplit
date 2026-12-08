'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  buildTripReport,
  computeBalances,
  type BalanceSheet,
  type CurrencySpec,
  type ExpenseInput,
  type PaymentInput,
  type TripContext as EngineTripContext,
  type TripReport,
} from '@/lib/settlement';
import { bundleToEngineInputs } from '@/lib/data/bundle';
import { rpcGetTripBundle } from '@/lib/data/rpc';
import { tripBundleQueryKey, useTripRealtime } from '@/lib/data/realtime';
import type { MemberRecord, PresencePeer, TripBundle } from '@/lib/data/types';
import { saveRecentTrip } from '@/lib/recent-trips';

export interface TripViewModel {
  bundle: TripBundle;
  me: MemberRecord | null;
  isAdmin: boolean;
  isClosed: boolean;
  currency: CurrencySpec;
  engineCtx: EngineTripContext;
  engineExpenses: ExpenseInput[];
  enginePayments: PaymentInput[];
  balanceSheet: BalanceSheet;
  report: TripReport;
  memberMap: ReadonlyMap<string, MemberRecord>;
  memberNames: ReadonlyMap<string, string>;
  stopNames: ReadonlyMap<string, string>;
  peers: PresencePeer[];
  onlineMemberIds: ReadonlySet<string>;
  realtimeStatus: 'connecting' | 'live' | 'offline';
  setEditingLabel: (label: string | null) => void;
  refresh: () => Promise<void>;
  isFetching: boolean;
}

const TripReactContext = createContext<TripViewModel | null>(null);

export function useTrip(): TripViewModel {
  const ctx = useContext(TripReactContext);
  if (!ctx) {
    throw new Error('useTrip must be used within TripProvider');
  }
  return ctx;
}

export function useTripQuery(tripId: string) {
  return useQuery({
    queryKey: tripBundleQueryKey(tripId),
    queryFn: () => rpcGetTripBundle(tripId),
    enabled: Boolean(tripId),
  });
}

export function TripProvider({
  tripId,
  bundle,
  isFetching,
  children,
}: {
  tripId: string;
  bundle: TripBundle;
  isFetching: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();

  const me = useMemo(
    () => bundle.members.find((m) => m.id === bundle.me_member_id) ?? null,
    [bundle.members, bundle.me_member_id],
  );

  const { peers, onlineMemberIds, realtimeStatus, setEditingLabel } = useTripRealtime(tripId, me);

  useEffect(() => {
    saveRecentTrip({
      tripId: bundle.trip.id,
      name: bundle.trip.name,
      joinCode: bundle.trip.join_code,
      myName: me?.display_name,
      isDemo: bundle.trip.is_demo,
    });
  }, [bundle.trip.id, bundle.trip.name, bundle.trip.join_code, bundle.trip.is_demo, me?.display_name]);

  const computed = useMemo(() => {
    const { ctx, expenses, payments } = bundleToEngineInputs(bundle);
    const balanceSheet = computeBalances(ctx, expenses, payments);
    const report = buildTripReport(ctx, expenses, payments);
    const memberMap = new Map(bundle.members.map((m) => [m.id, m]));
    const memberNames = new Map(bundle.members.map((m) => [m.id, m.display_name]));
    const stopNames = new Map(bundle.stops.map((s) => [s.id, s.name]));
    return {
      engineCtx: ctx,
      engineExpenses: expenses,
      enginePayments: payments,
      balanceSheet,
      report,
      memberMap,
      memberNames,
      stopNames,
    };
  }, [bundle]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: tripBundleQueryKey(tripId) });
  }, [queryClient, tripId]);

  const value: TripViewModel = useMemo(
    () => ({
      bundle,
      me,
      isAdmin: me?.role === 'admin',
      isClosed: bundle.trip.status === 'closed',
      currency: computed.engineCtx.currency,
      ...computed,
      peers,
      onlineMemberIds,
      realtimeStatus,
      setEditingLabel,
      refresh,
      isFetching,
    }),
    [bundle, me, computed, peers, onlineMemberIds, realtimeStatus, setEditingLabel, refresh, isFetching],
  );

  return <TripReactContext.Provider value={value}>{children}</TripReactContext.Provider>;
}

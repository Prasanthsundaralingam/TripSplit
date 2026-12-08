'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import type { MemberRecord, PresencePeer } from '@/lib/data/types';

export const tripBundleQueryKey = (tripId: string) => ['trip-bundle', tripId] as const;

export function useTripRealtime(tripId: string, me: MemberRecord | null) {
  const queryClient = useQueryClient();
  const [peers, setPeers] = useState<PresencePeer[]>([]);
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'live' | 'offline'>(
    'connecting',
  );
  const channelRef = useRef<RealtimeChannel | null>(null);
  const subscribedRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editingLabelRef = useRef<string | null>(null);
  const meRef = useRef<MemberRecord | null>(me);

  useEffect(() => {
    meRef.current = me;
  }, [me]);

  const scheduleInvalidate = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: tripBundleQueryKey(tripId) });
    }, 150);
  }, [queryClient, tripId]);

  const meId = me?.id ?? null;

  // Subscribe once per [tripId, meId] — safely await any StrictMode teardown first
  // so @supabase/realtime-js never reuses a closing channel instance on the same topic.
  useEffect(() => {
    if (!tripId) return;
    const supabase = getSupabaseBrowserClient();
    let cancelled = false;
    let activeChannel: RealtimeChannel | null = null;
    subscribedRef.current = false;

    const topic = `trip:${tripId}`;
    const fullTopic = `realtime:${topic}`;
    const fallbackId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 8)
        : 'guest';

    const connect = async () => {
      const stale = supabase.getChannels().filter((ch) => ch.topic === fullTopic);
      if (stale.length > 0) {
        await Promise.allSettled(stale.map((ch) => supabase.removeChannel(ch)));
      }
      if (cancelled) return;

      const channel = supabase.channel(topic, {
        config: {
          presence: {
            key: meId ?? `viewer-${fallbackId}`,
          },
        },
      });
      activeChannel = channel;
      channelRef.current = channel;

      const syncPresence = () => {
        if (cancelled) return;
        const state = channel.presenceState<PresencePeer>();
        const byMember = new Map<string, PresencePeer>();
        for (const entries of Object.values(state)) {
          for (const entry of entries ?? []) {
            if (entry && entry.memberId) {
              byMember.set(entry.memberId, entry);
            }
          }
        }
        setPeers([...byMember.values()]);
      };

      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'trips', filter: `id=eq.${tripId}` },
        scheduleInvalidate,
      );

      for (const table of [
        'trip_members',
        'stops',
        'expenses',
        'payments',
        'activity_log',
      ] as const) {
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table, filter: `trip_id=eq.${tripId}` },
          scheduleInvalidate,
        );
      }

      channel.on('presence', { event: 'sync' }, syncPresence);
      channel.on('presence', { event: 'join' }, syncPresence);
      channel.on('presence', { event: 'leave' }, syncPresence);

      channel.subscribe(async (status) => {
        if (cancelled) return;
        if (status === 'SUBSCRIBED') {
          subscribedRef.current = true;
          setRealtimeStatus('live');
          const currentMe = meRef.current;
          if (currentMe) {
            await channel.track({
              memberId: currentMe.id,
              name: currentMe.display_name,
              color: currentMe.color,
              avatarUrl: currentMe.avatar_url ?? null,
              editingLabel: editingLabelRef.current,
              onlineAt: new Date().toISOString(),
            } satisfies PresencePeer);
          }
          syncPresence();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          subscribedRef.current = false;
          setRealtimeStatus('offline');
        }
      });
    };

    void connect();

    return () => {
      cancelled = true;
      subscribedRef.current = false;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (channelRef.current === activeChannel) {
        channelRef.current = null;
      }
      if (activeChannel) {
        void supabase.removeChannel(activeChannel);
      }
    };
  }, [tripId, meId, scheduleInvalidate]);

  // Update tracked metadata smoothly if user changes name/color/avatar while connected
  useEffect(() => {
    const ch = channelRef.current;
    if (!ch || !subscribedRef.current || !me) return;
    void ch.track({
      memberId: me.id,
      name: me.display_name,
      color: me.color,
      avatarUrl: me.avatar_url ?? null,
      editingLabel: editingLabelRef.current,
      onlineAt: new Date().toISOString(),
    } satisfies PresencePeer);
  }, [me]);

  const setEditingLabel = useCallback((label: string | null) => {
    editingLabelRef.current = label;
    const ch = channelRef.current;
    const currentMe = meRef.current;
    if (!ch || !subscribedRef.current || !currentMe) return;
    void ch.track({
      memberId: currentMe.id,
      name: currentMe.display_name,
      color: currentMe.color,
      avatarUrl: currentMe.avatar_url ?? null,
      editingLabel: label,
      onlineAt: new Date().toISOString(),
    } satisfies PresencePeer);
  }, []);

  const onlineMemberIds = useMemo(() => {
    const ids = new Set<string>(peers.map((p) => p.memberId));
    if (meId && realtimeStatus === 'live') {
      ids.add(meId);
    }
    return ids;
  }, [peers, meId, realtimeStatus]);

  return { peers, onlineMemberIds, realtimeStatus, setEditingLabel };
}

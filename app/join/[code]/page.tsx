'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, CalendarClock, CheckCircle2, Clock, UserPlus, Users } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { rpcGetTripPreview, rpcJoinTrip } from '@/lib/data/rpc';
import { getSavedDisplayName, setSavedDisplayName } from '@/lib/session';
import { zonedDateTimeToIso } from '@/lib/timezone';
import { AvatarPicker } from '@/components/ui/AvatarPicker';
import { Avatar, Badge, Button, Card, Skeleton } from '@/components/ui/Primitives';

export default function JoinTripPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = use(params);
  const normalizedCode = code.trim().toUpperCase();
  const router = useRouter();

  const {
    data: preview,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['trip-preview', normalizedCode],
    queryFn: () => rpcGetTripPreview(normalizedCode),
    retry: false,
  });

  const [newName, setNewName] = useState(() => getSavedDisplayName());
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [useCustomJoin, setUseCustomJoin] = useState(false);
  const [customJoinDate, setCustomJoinDate] = useState('');
  const [customJoinTime, setCustomJoinTime] = useState('09:00');
  const [joining, setJoining] = useState(false);

  const handleClaim = async (memberId: string, name: string) => {
    setJoining(true);
    try {
      setSavedDisplayName(name);
      let res: { trip_id: string; member_id: string; joined_at: string };
      try {
        res = await rpcJoinTrip({
          joinCode: normalizedCode,
          claimMemberId: memberId,
          avatarUrl: avatarUrl ?? undefined,
        });
      } catch (innerErr) {
        if (avatarUrl && innerErr instanceof Error && innerErr.message.includes('join_trip')) {
          res = await rpcJoinTrip({ joinCode: normalizedCode, claimMemberId: memberId });
        } else {
          throw innerErr;
        }
      }
      toast.success(`Welcome back, ${name}!`);
      router.push(`/t/${res.trip_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not claim member profile.');
    } finally {
      setJoining(false);
    }
  };

  const handleJoinNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      toast.error('Please enter your name.');
      return;
    }

    let joinedAtIso: string | undefined = undefined;
    if (useCustomJoin && preview) {
      const joinDay = customJoinDate || preview.start_date;
      if (joinDay < preview.start_date || joinDay > preview.end_date) {
        toast.error(
          `Your actual join date (${joinDay}) must fall within the trip dates (${preview.start_date} to ${preview.end_date}).`,
        );
        return;
      }
      joinedAtIso = zonedDateTimeToIso(
        joinDay,
        customJoinTime || '09:00',
        preview.timezone || 'Asia/Kolkata',
      );
    }

    setJoining(true);
    try {
      setSavedDisplayName(newName.trim());
      let res: { trip_id: string; member_id: string; joined_at: string };
      try {
        res = await rpcJoinTrip({
          joinCode: normalizedCode,
          displayName: newName.trim(),
          joinedAt: joinedAtIso,
          avatarUrl: avatarUrl ?? undefined,
        });
      } catch (innerErr) {
        if (
          (joinedAtIso || avatarUrl) &&
          innerErr instanceof Error &&
          innerErr.message.includes('join_trip')
        ) {
          res = await rpcJoinTrip({
            joinCode: normalizedCode,
            displayName: newName.trim(),
          });
        } else {
          throw innerErr;
        }
      }
      toast.success(`Joined trip as ${newName.trim()}!`);
      router.push(`/t/${res.trip_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not join trip.');
    } finally {
      setJoining(false);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-12">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (error || !preview) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <Card className="w-full max-w-md p-6 text-center">
          <h1 className="text-lg font-bold text-foreground">Invite Code Not Found</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {error instanceof Error
              ? error.message
              : `No trip matches code "${normalizedCode}".`}
          </p>
          <div className="mt-5">
            <Link href="/">
              <Button>Back to Home</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const claimable = preview.members.filter((m) => m.is_claimable);

  return (
    <div className="min-h-dvh bg-background px-4 py-8">
      <div className="mx-auto max-w-md">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Home
        </Link>

        <Card className="mt-4 p-6">
          <div className="flex items-center justify-between gap-2">
            <Badge tone="indigo">Invite Code: {normalizedCode}</Badge>
            <Badge tone={preview.status === 'closed' ? 'amber' : 'green'}>
              {preview.status === 'closed' ? 'Closed' : 'Ongoing'}
            </Badge>
          </div>

          <h1 className="mt-3 text-2xl font-bold text-foreground">{preview.name}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {preview.start_date} → {preview.end_date} · {preview.currency}
          </p>

          {preview.route.length > 0 && (
            <div className="mt-3 rounded-xl bg-surface-muted px-3 py-2 text-xs text-foreground">
              <span className="font-semibold">Route: </span>
              {preview.route.join(' → ')}
            </div>
          )}

          {preview.already_member_id ? (
            <div className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center">
              <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-600" />
              <p className="mt-1.5 text-sm font-semibold text-foreground">
                You are already a member of this trip on this browser.
              </p>
              <Link href={`/t/${preview.trip_id}`} className="mt-3 block">
                <Button className="w-full">
                  Open Trip Dashboard <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          ) : preview.status === 'closed' ? (
            <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-center text-sm text-amber-900 dark:text-amber-200">
              This trip has already been closed by the Admin, so new members cannot join.
            </div>
          ) : (
            <>
              <form onSubmit={handleJoinNew} className="mt-6 space-y-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <UserPlus className="h-4 w-4 text-indigo-600" />
                  Join as a New Trip Member
                </div>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Enter your name (e.g. Neha)"
                  className="h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm focus:border-indigo-500 focus:outline-none"
                />

                <div className="rounded-xl border border-border bg-surface-muted/50 p-3">
                  <div className="mb-1.5 text-xs font-medium text-foreground">
                    Profile Picture / Icon (Optional)
                  </div>
                  <AvatarPicker
                    name={newName || '?'}
                    value={avatarUrl}
                    onChange={setAvatarUrl}
                  />
                </div>

                <div className="rounded-xl border border-border bg-surface-muted/50 p-3 space-y-2.5">
                  <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
                    <span>
                      By default, your join timestamp is recorded automatically right now — you
                      won&apos;t be charged for earlier expenses unless an Admin explicitly includes
                      you.
                    </span>
                  </p>

                  <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCustomJoin}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setUseCustomJoin(checked);
                        if (checked && !customJoinDate) {
                          setCustomJoinDate(preview.start_date);
                        }
                      }}
                      className="h-4 w-4 rounded accent-indigo-600"
                    />
                    <CalendarClock className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                    <span>Joined the trip earlier? Set your actual join date &amp; time</span>
                  </label>

                  {useCustomJoin && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <label
                          htmlFor="actual-join-date"
                          className="mb-1 block text-[11px] font-medium text-muted-foreground"
                        >
                          Actual Join Date *
                        </label>
                        <input
                          id="actual-join-date"
                          type="date"
                          required
                          min={preview.start_date}
                          max={preview.end_date}
                          value={customJoinDate || preview.start_date}
                          onChange={(e) => setCustomJoinDate(e.target.value)}
                          className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="actual-join-time"
                          className="mb-1 block text-[11px] font-medium text-muted-foreground"
                        >
                          Join Time *
                        </label>
                        <input
                          id="actual-join-time"
                          type="time"
                          required
                          value={customJoinTime}
                          onChange={(e) => setCustomJoinTime(e.target.value)}
                          className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <Button type="submit" size="lg" className="w-full" loading={joining}>
                  Join Trip Now
                </Button>
              </form>

              {claimable.length > 0 && (
                <div className="mt-6 border-t border-border pt-4">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Users className="h-4 w-4 text-teal-600" />
                    Already added by a friend? Tap your name to claim:
                  </div>
                  <div className="mt-2.5 grid gap-2">
                    {claimable.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        disabled={joining}
                        onClick={() => handleClaim(m.id, m.display_name)}
                        className="flex items-center justify-between rounded-xl border border-border bg-surface-muted/60 px-3 py-2 text-left text-sm hover:border-indigo-500 hover:bg-surface cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <Avatar
                            name={m.display_name}
                            color={m.color}
                            avatarUrl={m.avatar_url}
                            size="sm"
                          />
                          <div>
                            <div className="font-medium text-foreground">{m.display_name}</div>
                            <div className="text-[11px] text-muted-foreground">
                              Joined {new Date(m.joined_at).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                          That&apos;s me →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

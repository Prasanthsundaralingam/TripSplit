'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Copy,
  Lock,
  RefreshCw,
  Shield,
  Unlock,
  UserCheck,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { Modal } from '@/components/ui/Modal';
import { AvatarPicker } from '@/components/ui/AvatarPicker';
import { Avatar, Badge, Button, Card } from '@/components/ui/Primitives';
import {
  rpcAddMember,
  rpcCloseTrip,
  rpcMarkMemberLeft,
  rpcMarkMemberReturned,
  rpcRegenerateJoinCode,
  rpcReopenTrip,
  rpcUnlinkMemberDevice,
  rpcUpdateMember,
  rpcUpdateTrip,
} from '@/lib/data/rpc';
import type { MemberRecord } from '@/lib/data/types';
import { setSavedDisplayName } from '@/lib/session';
import { localDateOf, parseMoney, toMajorString } from '@/lib/settlement';
import { isoToZonedDateTime, zonedDateTimeToIso } from '@/lib/timezone';

function toZonedDatetimeInput(iso: string, timeZone: string): string {
  const { date, time } = isoToZonedDateTime(iso, timeZone);
  return date ? `${date}T${time}` : '';
}

function splitLocalInput(val: string): { date: string; time: string } | null {
  if (!val || !val.includes('T')) return null;
  const [date, time] = val.split('T');
  return date ? { date, time: (time || '00:00').slice(0, 5) } : null;
}

function PersonalProfileCard({
  me,
  onSaved,
}: {
  me: MemberRecord;
  onSaved: () => Promise<void>;
}) {
  const [myDisplayName, setMyDisplayName] = useState(me.display_name);
  const [myUpi, setMyUpi] = useState(me.upi_id ?? '');
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(me.avatar_url ?? null);
  const [savingProfile, setSavingProfile] = useState(false);

  const handleSaveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myDisplayName.trim()) {
      toast.error('Name cannot be empty.');
      return;
    }
    if (myUpi.trim() && !/^[A-Za-z0-9._-]{2,255}@[A-Za-z]{2,64}$/.test(myUpi.trim())) {
      toast.error('Please enter a valid UPI ID like name@okicici (or leave blank).');
      return;
    }
    setSavingProfile(true);
    try {
      await rpcUpdateMember({
        memberId: me.id,
        expectedVersion: me.version,
        patch: {
          display_name: myDisplayName.trim(),
          upi_id: myUpi.trim(),
          avatar_url: myAvatarUrl ?? '',
        },
      });
      setSavedDisplayName(myDisplayName.trim());
      await onSaved();
      toast.success('Updated your profile!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update profile');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <Card className="p-5">
      <h2 className="text-base font-bold text-foreground">Your Profile, Photo &amp; UPI Handle</h2>
      <p className="text-xs text-muted-foreground">
        Your photo, display name, and UPI ID are visible to trip members so everyone can identify
        and pay you directly.
      </p>
      <form onSubmit={handleSaveMyProfile} className="mt-4 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">
            Profile Picture / Icon
          </label>
          <AvatarPicker
            name={myDisplayName || me.display_name}
            color={me.color}
            value={myAvatarUrl}
            onChange={setMyAvatarUrl}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="my-prof-name" className="mb-1 block text-xs font-medium">
              Display Name
            </label>
            <input
              id="my-prof-name"
              type="text"
              maxLength={40}
              value={myDisplayName}
              onChange={(e) => setMyDisplayName(e.target.value)}
              className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="my-prof-upi" className="mb-1 block text-xs font-medium">
              UPI ID (Visible to Trip Members)
            </label>
            <input
              id="my-prof-upi"
              type="text"
              value={myUpi}
              onChange={(e) => setMyUpi(e.target.value)}
              placeholder="e.g. aman@okicici"
              className="h-10 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" loading={savingProfile} className="w-full sm:w-auto">
              Save Profile
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

export default function TripSettingsPage() {
  const router = useRouter();
  const { bundle, me, isAdmin, isClosed, currency, engineCtx, onlineMemberIds, refresh } =
    useTrip();

  // Add Member (Admin)
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberJoinDate, setNewMemberJoinDate] = useState(bundle.trip.start_date);
  const [addingMember, setAddingMember] = useState(false);

  // Mark Left Early Modal
  const [leavingMember, setLeavingMember] = useState<MemberRecord | null>(null);
  const [leaveAtLocal, setLeaveAtLocal] = useState('');
  const [savingLeave, setSavingLeave] = useState(false);

  // Edit Join Timestamp Modal
  const [editingJoinMember, setEditingJoinMember] = useState<MemberRecord | null>(null);
  const [joinAtLocal, setJoinAtLocal] = useState('');
  const [savingJoin, setSavingJoin] = useState(false);

  // Trip Settings (Admin)
  const [tripName, setTripName] = useState(bundle.trip.name);
  const [startDate, setStartDate] = useState(bundle.trip.start_date);
  const [endDate, setEndDate] = useState(bundle.trip.end_date);
  const [budgetText, setBudgetText] = useState(
    bundle.trip.budget_minor ? toMajorString(Number(bundle.trip.budget_minor), currency) : '',
  );
  const [savingTrip, setSavingTrip] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const handleAddPlaceholderMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim()) return;
    setAddingMember(true);
    try {
      const joinedIso = zonedDateTimeToIso(newMemberJoinDate, '08:00', engineCtx.timeZone);
      await rpcAddMember({
        tripId: bundle.trip.id,
        displayName: newMemberName.trim(),
        joinedAt: joinedIso,
      });
      setNewMemberName('');
      await refresh();
      toast.success(`Added ${newMemberName.trim()} to the trip!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add member');
    } finally {
      setAddingMember(false);
    }
  };

  const handleConfirmMarkLeft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leavingMember || !leaveAtLocal) return;
    const parts = splitLocalInput(leaveAtLocal);
    if (!parts) return;
    setSavingLeave(true);
    try {
      const iso = zonedDateTimeToIso(parts.date, parts.time, engineCtx.timeZone);
      await rpcMarkMemberLeft({ memberId: leavingMember.id, leftAt: iso });
      await refresh();
      toast.success(
        `${leavingMember.display_name} marked inactive from that exact time — automatically excluded from later expenses!`,
      );
      setLeavingMember(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not mark member as left');
    } finally {
      setSavingLeave(false);
    }
  };

  const handleConfirmEditJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJoinMember || !joinAtLocal) return;
    const parts = splitLocalInput(joinAtLocal);
    if (!parts) return;
    setSavingJoin(true);
    try {
      const iso = zonedDateTimeToIso(parts.date, parts.time, engineCtx.timeZone);
      await rpcUpdateMember({
        memberId: editingJoinMember.id,
        expectedVersion: editingJoinMember.version,
        patch: { joined_at: iso },
      });
      await refresh();
      toast.success(`Updated ${editingJoinMember.display_name}’s join timestamp.`);
      setEditingJoinMember(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update join timestamp');
    } finally {
      setSavingJoin(false);
    }
  };

  const handleSaveTripSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (endDate < startDate) {
      toast.error('End date cannot be before start date.');
      return;
    }
    let budgetMinor: number | null = null;
    if (budgetText.trim()) {
      const p = parseMoney(budgetText, currency);
      if (!p.ok || p.value <= 0) {
        toast.error(p.ok ? 'Budget must be greater than zero.' : p.error.message);
        return;
      }
      budgetMinor = p.value;
    }
    setSavingTrip(true);
    try {
      await rpcUpdateTrip({
        tripId: bundle.trip.id,
        expectedVersion: bundle.trip.version,
        patch: {
          name: tripName.trim(),
          start_date: startDate,
          end_date: endDate,
          budget_minor: budgetMinor,
        },
      });
      await refresh();
      toast.success('Trip settings saved!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update trip settings');
    } finally {
      setSavingTrip(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Personal Profile, Photo & UPI */}
      {me && <PersonalProfileCard key={`${me.id}-${me.version}`} me={me} onSaved={refresh} />}

      {/* Group Members & Join/Leave Participation Management (PS 4.1.3–4.1.5) */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-foreground">
              Members, Roles &amp; Early-Leaver Controls
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAdmin
                ? 'As Trip Admin, you can mark members as left/inactive from any date/time, adjust join dates, or promote Admins.'
                : 'You are a Trip Member. Only Trip Admins can edit member roles or exit dates.'}
            </p>
          </div>
          <Badge tone={isAdmin ? 'teal' : 'neutral'}>
            Your Role: {isAdmin ? 'Trip Admin' : 'Member'}
          </Badge>
        </div>

        <div className="mt-4 divide-y divide-border">
          {bundle.members.map((m) => {
            const isOnline = onlineMemberIds.has(m.id);
            return (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="flex items-center gap-3">
                  <Avatar
                    name={m.display_name}
                    color={m.color}
                    avatarUrl={m.avatar_url}
                    online={isOnline}
                    inactive={Boolean(m.left_at)}
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-foreground">{m.display_name}</span>
                      {m.is_me && <Badge tone="indigo">You</Badge>}
                      <Badge tone={m.role === 'admin' ? 'teal' : 'neutral'}>
                        {m.role === 'admin' ? 'Admin' : 'Member'}
                      </Badge>
                      {isOnline && <Badge tone="green">Online</Badge>}
                      {m.left_at && (
                        <Badge tone="amber">
                          Left {localDateOf(m.left_at, engineCtx.timeZone)}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      Joined:{' '}
                      {new Date(m.joined_at).toLocaleString([], {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                      {m.left_at &&
                        ` · Exited: ${new Date(m.left_at).toLocaleString([], {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}`}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                      {m.upi_id ? (
                        <>
                          <span className="text-muted-foreground">
                            UPI: <strong className="font-mono text-foreground">{m.upi_id}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard
                                .writeText(m.upi_id!)
                                .then(() => toast.success(`Copied ${m.display_name}’s UPI ID!`))
                                .catch(() => toast.error('Could not copy UPI ID'));
                            }}
                            className="inline-flex items-center gap-1 rounded border border-border bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 hover:bg-indigo-500/15 dark:text-indigo-400 cursor-pointer"
                          >
                            <Copy className="h-2.5 w-2.5" /> Copy UPI
                          </button>
                        </>
                      ) : (
                        <span className="text-muted-foreground">UPI: Not added yet</span>
                      )}
                    </div>
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingJoinMember(m);
                        setJoinAtLocal(toZonedDatetimeInput(m.joined_at, engineCtx.timeZone));
                      }}
                    >
                      Edit Join Time
                    </Button>

                    {m.left_at ? (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={busyAction === `return-${m.id}`}
                        onClick={async () => {
                          setBusyAction(`return-${m.id}`);
                          try {
                            await rpcMarkMemberReturned(m.id);
                            await refresh();
                            toast.success(`${m.display_name} marked active again.`);
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'Action failed');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        <UserCheck className="h-3.5 w-3.5" /> Mark Active
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setLeavingMember(m);
                          setLeaveAtLocal(
                            toZonedDatetimeInput(new Date().toISOString(), engineCtx.timeZone),
                          );
                        }}
                      >
                        <UserMinus className="h-3.5 w-3.5" /> Mark Left / Inactive
                      </Button>
                    )}

                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busyAction === `role-${m.id}`}
                    onClick={async () => {
                      setBusyAction(`role-${m.id}`);
                      try {
                        await rpcUpdateMember({
                          memberId: m.id,
                          expectedVersion: m.version,
                          patch: { role: m.role === 'admin' ? 'member' : 'admin' },
                        });
                        await refresh();
                        toast.success(`Updated ${m.display_name}’s role.`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Could not change role');
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    {m.role === 'admin' ? 'Demote' : 'Make Admin'}
                  </Button>

                    {m.is_claimed && !m.is_me && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await rpcUnlinkMemberDevice(m.id);
                            await refresh();
                            toast.success(`Unlinked ${m.display_name}’s device so they can reclaim.`);
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'Could not unlink');
                          }
                        }}
                      >
                        Unlink Device
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Admin: Add Pre-Trip / Placeholder Member */}
        {isAdmin && !isClosed && (
          <form
            onSubmit={handleAddPlaceholderMember}
            className="mt-4 border-t border-border pt-4"
          >
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <UserPlus className="h-3.5 w-3.5 text-indigo-600" />
              Add Member by Name (They can claim their spot via the invite link later)
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                maxLength={40}
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="Friend's name (e.g. Neha)"
                className="h-10 rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="date"
                value={newMemberJoinDate}
                onChange={(e) => setNewMemberJoinDate(e.target.value)}
                aria-label="Member join date"
                className="h-10 rounded-xl border border-border bg-surface px-3 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <Button type="submit" variant="outline" loading={addingMember}>
                <UserPlus className="h-4 w-4" /> Add Member
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* Admin: Trip Settings & Lifecycle */}
      {isAdmin && (
        <Card className="p-5">
          <h2 className="text-base font-bold text-foreground">Trip Settings &amp; Closure</h2>
          <form onSubmit={handleSaveTripSettings} className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="set-trip-name" className="mb-1 block text-xs font-medium">
                  Trip Name
                </label>
                <input
                  id="set-trip-name"
                  type="text"
                  required
                  value={tripName}
                  onChange={(e) => setTripName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="set-trip-budget" className="mb-1 block text-xs font-medium">
                  Group Budget ({currency.code})
                </label>
                <input
                  id="set-trip-budget"
                  type="text"
                  inputMode="decimal"
                  value={budgetText}
                  onChange={(e) => setBudgetText(e.target.value)}
                  placeholder="Optional"
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="set-start" className="mb-1 block text-xs font-medium">
                  Start Date
                </label>
                <input
                  id="set-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="set-end" className="mb-1 block text-xs font-medium">
                  End Date
                </label>
                <input
                  id="set-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div className="flex flex-wrap gap-2">
                <Button type="submit" loading={savingTrip}>
                  Save Trip Settings
                </Button>
                <Button
                  variant="outline"
                  loading={busyAction === 'regen'}
                  onClick={async () => {
                    setBusyAction('regen');
                    try {
                      const code = await rpcRegenerateJoinCode(bundle.trip.id);
                      await refresh();
                      toast.success(`New invite code generated: ${code}`);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Failed');
                    } finally {
                      setBusyAction(null);
                    }
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Rotate Invite Code
                </Button>
              </div>

              <Button
                variant={isClosed ? 'outline' : 'danger'}
                loading={busyAction === 'close'}
                onClick={async () => {
                  setBusyAction('close');
                  try {
                    if (isClosed) {
                      await rpcReopenTrip(bundle.trip.id);
                      await refresh();
                      toast.success('Trip reopened.');
                    } else {
                      await rpcCloseTrip(bundle.trip.id);
                      await refresh();
                      toast.success('Trip closed! Opening Final Analysis & Settlement...');
                      router.push(`/t/${bundle.trip.id}/report`);
                    }
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Failed');
                  } finally {
                    setBusyAction(null);
                  }
                }}
              >
                {isClosed ? (
                  <>
                    <Unlock className="h-4 w-4" /> Reopen Trip
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" /> Close Trip for Final Settlement
                  </>
                )}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Modal: Mark Left / Inactive From a Given Point */}
      <Modal
        open={Boolean(leavingMember)}
        onClose={() => setLeavingMember(null)}
        title={leavingMember ? `Mark ${leavingMember.display_name} as Left / Inactive` : 'Mark Left'}
        subtitle="They will automatically be excluded from all expenses after this date & time."
      >
        <form onSubmit={handleConfirmMarkLeft} className="space-y-4">
          <div>
            <label htmlFor="leave-dt" className="mb-1 block text-xs font-medium">
              Exit Date &amp; Time
            </label>
            <input
              id="leave-dt"
              type="datetime-local"
              required
              value={leaveAtLocal}
              onChange={(e) => setLeaveAtLocal(e.target.value)}
              className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setLeavingMember(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={savingLeave}>
              Confirm Exit Time
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Edit Member Join Date & Time */}
      <Modal
        open={Boolean(editingJoinMember)}
        onClose={() => setEditingJoinMember(null)}
        title={
          editingJoinMember ? `Edit ${editingJoinMember.display_name}’s Join Time` : 'Edit Join Time'
        }
        subtitle="By default, members are only charged for expenses on or after their join date."
      >
        <form onSubmit={handleConfirmEditJoin} className="space-y-4">
          <div>
            <label htmlFor="join-dt" className="mb-1 block text-xs font-medium">
              Join Date &amp; Time
            </label>
            <input
              id="join-dt"
              type="datetime-local"
              required
              value={joinAtLocal}
              onChange={(e) => setJoinAtLocal(e.target.value)}
              className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditingJoinMember(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingJoin}>
              Update Join Time
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

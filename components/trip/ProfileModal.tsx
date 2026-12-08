'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { AvatarPicker } from '@/components/ui/AvatarPicker';
import { Button } from '@/components/ui/Primitives';
import { rpcUpdateMember } from '@/lib/data/rpc';
import type { MemberRecord } from '@/lib/data/types';
import { setSavedDisplayName } from '@/lib/session';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  me: MemberRecord | null;
  onSaved: () => Promise<void>;
}

export function ProfileModal(props: ProfileModalProps) {
  if (!props.open || !props.me) return null;
  return (
    <ProfileModalInner
      key={`${props.me.id}-${props.me.version}`}
      open={props.open}
      onClose={props.onClose}
      me={props.me}
      onSaved={props.onSaved}
    />
  );
}

function ProfileModalInner({
  open,
  onClose,
  me,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  me: MemberRecord;
  onSaved: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(me.display_name);
  const [upiId, setUpiId] = useState(me.upi_id ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(me.avatar_url ?? null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      toast.error('Display name cannot be empty.');
      return;
    }
    if (upiId.trim() && !/^[A-Za-z0-9._-]{2,255}@[A-Za-z]{2,64}$/.test(upiId.trim())) {
      toast.error('Please enter a valid UPI ID (e.g. neha@okaxis) or leave blank.');
      return;
    }

    setSaving(true);
    try {
      await rpcUpdateMember({
        memberId: me.id,
        expectedVersion: me.version,
        patch: {
          display_name: displayName.trim(),
          upi_id: upiId.trim(),
          avatar_url: avatarUrl ?? '',
        },
      });
      setSavedDisplayName(displayName.trim());
      await onSaved();
      toast.success('Profile updated!');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Your Profile (${me.role === 'admin' ? 'Trip Admin' : 'Member'})`}
      subtitle="Your photo, name, and UPI handle are visible to trip members so everyone can identify and pay you."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">
            Profile Picture / Icon
          </label>
          <AvatarPicker
            name={displayName || me.display_name}
            color={me.color}
            value={avatarUrl}
            onChange={setAvatarUrl}
          />
        </div>

        <div>
          <label htmlFor="quick-prof-name" className="mb-1 block text-xs font-medium">
            Display Name *
          </label>
          <input
            id="quick-prof-name"
            type="text"
            required
            maxLength={40}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="quick-prof-upi" className="mb-1 block text-xs font-medium">
            UPI ID (Visible to Trip Members for Payments)
          </label>
          <input
            id="quick-prof-upi"
            type="text"
            value={upiId}
            onChange={(e) => setUpiId(e.target.value)}
            placeholder="e.g. neha@okaxis"
            className="h-10 w-full rounded-xl border border-border bg-surface px-3 font-mono text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save Profile
          </Button>
        </div>
      </form>
    </Modal>
  );
}

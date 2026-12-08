'use client';

import { useState } from 'react';
import { Check, Copy, Share2, Wifi } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Primitives';

export function InviteModal({
  open,
  onClose,
  tripName,
  joinCode,
}: {
  open: boolean;
  onClose: () => void;
  tripName: string;
  joinCode: string;
}) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [lanHost, setLanHost] = useState('');

  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  const baseOrigin =
    typeof window !== 'undefined'
      ? isLocalhost && lanHost.trim()
        ? `${window.location.protocol}//${lanHost.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}${
            lanHost.includes(':') ? '' : window.location.port ? `:${window.location.port}` : ''
          }`
        : window.location.origin
      : process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

  const joinUrl = `${baseOrigin}/join/${joinCode}`;

  const { data: qrDataUrl } = useQuery({
    queryKey: ['invite-qr', joinUrl],
    enabled: open,
    queryFn: () =>
      QRCode.toDataURL(joinUrl, {
        margin: 1,
        width: 200,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      }),
  });

  const copyText = async (text: string, which: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'code') {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      } else {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 1800);
      }
      toast.success(which === 'code' ? 'Join code copied!' : 'Invite link copied!');
    } catch {
      toast.error('Could not copy automatically — please select and copy.');
    }
  };

  const shareNative = async () => {
    const shareText = `Join "${tripName}" on TripSplit! Use code ${joinCode} or open: ${joinUrl}`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: `${tripName} — TripSplit`, text: shareText, url: joinUrl });
        return;
      } catch {
        // Fall through to WhatsApp link
      }
    }
    window.open(
      `https://wa.me/?text=${encodeURIComponent(shareText)}`,
      '_blank',
      'noopener,noreferrer',
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite Friends to This Trip"
      subtitle="Anyone with this link or code can join anytime — late joiners have their join date recorded automatically."
    >
      <div className="space-y-4">
        {qrDataUrl && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-white p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrDataUrl} alt={`QR code to join ${tripName}`} className="h-40 w-40" />
            <span className="mt-1.5 text-xs text-slate-500">Scan with phone camera to join</span>
          </div>
        )}

        {isLocalhost && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
              <Wifi className="h-3.5 w-3.5 shrink-0" />
              <span>Scanning on a phone over local Wi-Fi?</span>
            </div>
            <p className="mt-0.5 text-amber-800/90 dark:text-amber-200/80">
              Phones can&apos;t open <code>localhost</code>. Type your PC&apos;s Wi-Fi IP below (or
              deploy to Vercel for universal 4G/5G phone access):
            </p>
            <input
              type="text"
              value={lanHost}
              onChange={(e) => setLanHost(e.target.value)}
              placeholder="e.g. 192.168.1.10"
              className="mt-1.5 h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-foreground focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}

        <div className="rounded-xl border border-border bg-surface-muted p-3.5">
          <div className="text-xs font-medium text-muted-foreground">6-Character Join Code</div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="font-mono text-2xl font-bold tracking-[0.22em] text-foreground">
              {joinCode}
            </span>
            <Button size="sm" variant="outline" onClick={() => copyText(joinCode, 'code')}>
              {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCode ? 'Copied' : 'Copy Code'}
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-surface-muted p-3.5">
          <div className="text-xs font-medium text-muted-foreground">Shareable Invite Link</div>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              readOnly
              value={joinUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="h-9 flex-1 truncate rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:outline-none"
            />
            <Button size="sm" onClick={() => copyText(joinUrl, 'link')}>
              {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedLink ? 'Copied' : 'Copy Link'}
            </Button>
          </div>
        </div>

        <Button variant="secondary" className="w-full" onClick={shareNative}>
          <Share2 className="h-4 w-4" />
          Share via WhatsApp / Phone
        </Button>
      </div>
    </Modal>
  );
}

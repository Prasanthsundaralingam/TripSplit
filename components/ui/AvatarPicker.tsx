'use client';

import { useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { toast } from 'sonner';
import { AVATAR_PRESETS, compressImageToAvatarDataUrl } from '@/lib/avatar';
import { Avatar, Button } from '@/components/ui/Primitives';

export function AvatarPicker({
  name,
  color = '#4F46E5',
  value,
  onChange,
}: {
  name: string;
  color?: string;
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [processing, setProcessing] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setProcessing(true);
    try {
      const dataUrl = await compressImageToAvatarDataUrl(file);
      onChange(dataUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load photo.');
    } finally {
      setProcessing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={name || '?'} color={color} avatarUrl={value} size="lg" />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <Button
            size="sm"
            variant="outline"
            loading={processing}
            onClick={() => inputRef.current?.click()}
          >
            <Camera className="h-3.5 w-3.5" />
            Upload Photo
          </Button>
          {value && (
            <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
              <X className="h-3.5 w-3.5" />
              Use Initials
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-muted-foreground">Or quick icon:</span>
        {AVATAR_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            title={preset.label}
            onClick={() => onChange(preset.url)}
            className={`rounded-full p-0.5 transition-transform hover:scale-105 cursor-pointer ${
              value === preset.url ? 'ring-2 ring-indigo-600' : ''
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preset.url} alt={preset.label} className="h-7 w-7 rounded-full" />
          </button>
        ))}
      </div>
    </div>
  );
}

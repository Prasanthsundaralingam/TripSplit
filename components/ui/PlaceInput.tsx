'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, MapPin } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { KNOWN_PLACES, lookupKnownPlace } from '@/lib/travel';
import { cn } from '@/lib/utils';

export interface PlaceSelection {
  name: string;
  place_label: string | null;
  lat: number | null;
  lng: number | null;
}

export function PlaceInput({
  label,
  placeholder,
  value,
  onChange,
  required = false,
  id,
}: {
  label: string;
  placeholder?: string;
  value: PlaceSelection;
  onChange: (next: PlaceSelection) => void;
  required?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trimmed = value.name.trim();

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const localMatches = useMemo(() => {
    if (trimmed.length < 2) return [];
    const q = trimmed.toLowerCase();
    return KNOWN_PLACES.filter(
      (p) => p.name.toLowerCase().includes(q) || p.label.toLowerCase().includes(q),
    ).slice(0, 5);
  }, [trimmed]);

  const { data: remoteMatches } = useQuery({
    queryKey: ['geocode', trimmed.toLowerCase()],
    enabled: open && trimmed.length >= 2,
    staleTime: 300_000,
    queryFn: async () => {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`);
      if (!res.ok) return [];
      const json = (await res.json()) as {
        results?: Array<{ name: string; label: string; lat: number; lng: number }>;
      };
      return json.results ?? [];
    },
  });

  const suggestions =
    remoteMatches && remoteMatches.length > 0 ? remoteMatches : localMatches;

  const handleTextChange = (raw: string) => {
    setOpen(true);
    const exact = lookupKnownPlace(raw);
    if (exact) {
      onChange({
        name: raw,
        place_label: exact.label,
        lat: exact.lat,
        lng: exact.lng,
      });
    } else {
      onChange({
        name: raw,
        place_label: null,
        lat: null,
        lng: null,
      });
    }
  };

  const handleSelect = (item: { name: string; label: string; lat: number; lng: number }) => {
    setOpen(false);
    onChange({
      name: item.name,
      place_label: item.label,
      lat: item.lat,
      lng: item.lng,
    });
  };

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-foreground">
        {label}
      </label>
      <div className="relative">
        <MapPin className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          id={id}
          type="text"
          required={required}
          value={value.name}
          onFocus={() => setOpen(true)}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder={placeholder ?? 'e.g. Jaipur'}
          autoComplete="off"
          className={cn(
            'h-10 w-full rounded-xl border border-border bg-surface pr-8 pl-9 text-sm text-foreground',
            'placeholder:text-muted-foreground focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20',
          )}
        />
        {value.lat !== null && (
          <span
            title="Map coordinates pinned"
            className="absolute top-1/2 right-2.5 -translate-y-1/2 text-emerald-600 dark:text-emerald-400"
          >
            <Check className="h-4 w-4" />
          </span>
        )}
      </div>

      {open && trimmed.length >= 2 && suggestions.length > 0 && (
        <ul className="absolute z-40 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-border bg-surface py-1 shadow-lg">
          {suggestions.map((item) => (
            <li key={`${item.name}-${item.lat}-${item.lng}`}>
              <button
                type="button"
                onClick={() => handleSelect(item)}
                className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-sm hover:bg-surface-muted cursor-pointer"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{item.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{item.label}</div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

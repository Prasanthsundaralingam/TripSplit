'use client';

import { Sparkles, Utensils, Landmark, Lightbulb } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '@/components/ui/Modal';
import { Badge, Skeleton } from '@/components/ui/Primitives';
import type { StopGuide } from '@/app/api/suggest/route';

export function StopSuggestionsModal({
  stopName,
  open,
  onClose,
}: {
  stopName: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { data: guide, isLoading } = useQuery({
    queryKey: ['stop-guide', stopName?.toLowerCase() ?? ''],
    enabled: open && Boolean(stopName),
    staleTime: 600_000,
    queryFn: async () => {
      const res = await fetch(`/api/suggest?stop=${encodeURIComponent(stopName!)}`);
      const json = (await res.json()) as { guide?: StopGuide };
      return json.guide ?? null;
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={stopName ? `Explore ${stopName}` : 'Stop Guide'}
      subtitle="Suggested sights, local food & practical travel tips (advisory only — never affects money math)."
    >
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : guide ? (
        <div className="space-y-4 text-sm">
          <div className="flex items-center justify-between">
            <Badge tone={guide.source === 'gemini' ? 'indigo' : 'teal'}>
              <Sparkles className="h-3 w-3" />
              {guide.source === 'gemini' ? 'Gemini AI Travel Guide' : 'Curated Destination Guide'}
            </Badge>
          </div>

          <div className="rounded-xl border border-border bg-surface-muted/60 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Landmark className="h-4 w-4 text-indigo-600" />
              Places to Visit
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-foreground">
              {guide.placesToVisit.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-border bg-surface-muted/60 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Utensils className="h-4 w-4 text-orange-600" />
              Local Food to Try
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-foreground">
              {guide.localFood.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-teal-500/30 bg-teal-500/10 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-teal-900 dark:text-teal-200">
              <Lightbulb className="h-4 w-4 text-teal-600" />
              Group Travel Tip
            </div>
            <p className="mt-1 text-xs text-teal-900 dark:text-teal-200">{guide.travelTip}</p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No suggestions available right now.</p>
      )}
    </Modal>
  );
}

'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Edit3,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTrip } from '@/components/trip/TripContext';
import { StopModal } from '@/components/route/StopModal';
import { StopSuggestionsModal } from '@/components/route/StopSuggestionsModal';
import {
  rpcDeleteStop,
  rpcMoveStop,
  rpcRestoreStop,
  rpcUpdateStop,
} from '@/lib/data/rpc';
import type { StopRecord } from '@/lib/data/types';
import {
  estimateLeg,
  formatDurationMinutes,
  lookupKnownPlace,
  TRAVEL_MODES,
  TRAVEL_MODE_META,
  type TravelMode,
} from '@/lib/travel';
import { Badge, Button, Card, Skeleton } from '@/components/ui/Primitives';

const RouteMap = dynamic(() => import('@/components/route/RouteMap'), {
  ssr: false,
  loading: () => <Skeleton className="h-80 w-full sm:h-96" />,
});

function coordsOf(stop: StopRecord | undefined) {
  if (!stop) return null;
  if (stop.lat !== null && stop.lng !== null) return { lat: stop.lat, lng: stop.lng };
  const known = lookupKnownPlace(stop.name);
  return known ? { lat: known.lat, lng: known.lng } : null;
}

export default function TripRoutePage() {
  const { bundle, isClosed, refresh, setEditingLabel } = useTrip();
  const stops = bundle.stops;

  const [modalOpen, setModalOpen] = useState(false);
  const [editingStop, setEditingStop] = useState<StopRecord | null>(null);
  const [afterStop, setAfterStop] = useState<StopRecord | null>(null);
  const [defaultMode, setDefaultMode] = useState<TravelMode>('car');
  const [guideStopName, setGuideStopName] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const openInsertAfter = (anchor: StopRecord | null, inheritedMode: TravelMode = 'car') => {
    setEditingStop(null);
    setAfterStop(anchor);
    setDefaultMode(inheritedMode);
    setEditingLabel('editing the route');
    setModalOpen(true);
  };

  const openEditStop = (stop: StopRecord) => {
    setEditingStop(stop);
    setAfterStop(null);
    setEditingLabel(`editing stop ${stop.name}`);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingLabel(null);
  };

  const handleModeChange = async (stop: StopRecord, prevStop: StopRecord, nextMode: TravelMode) => {
    if (stop.leg_mode === nextMode) return;
    setBusyId(stop.id);
    try {
      const a = coordsOf(prevStop);
      const b = coordsOf(stop);
      const est = a && b ? estimateLeg(a, b, nextMode) : null;
      await rpcUpdateStop({
        stopId: stop.id,
        expectedVersion: stop.version,
        patch: {
          leg_mode: nextMode,
          ...(est
            ? {
                leg_distance_km: est.distanceKm,
                leg_duration_minutes: est.durationMinutes,
              }
            : {}),
        },
      });
      await refresh();
      toast.success(
        `${prevStop.name} → ${stop.name} updated to ${TRAVEL_MODE_META[nextMode].label}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change travel mode');
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const target = stops[index];
    if (!target) return;
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= stops.length) return;

    // Build array without target and determine anchor right before newIndex
    const without = stops.filter((_, i) => i !== index);
    const anchor = newIndex === 0 ? null : without[newIndex - 1];

    setBusyId(target.id);
    try {
      await rpcMoveStop({ stopId: target.id, afterStopId: anchor?.id ?? null });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not reorder stop');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (stop: StopRecord) => {
    if (stops.length <= 2) {
      toast.error('A route must keep at least 2 stops (Origin and Destination).');
      return;
    }
    setBusyId(stop.id);
    try {
      await rpcDeleteStop(stop.id);
      await refresh();
      toast.success(`Removed "${stop.name}" from route`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await rpcRestoreStop(stop.id);
              await refresh();
              toast.success(`Restored "${stop.name}"`);
            } catch {
              toast.error('Could not restore stop');
            }
          },
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove stop');
    } finally {
      setBusyId(null);
    }
  };

  // Compute total estimated travel distance & time across all legs
  let totalKm = 0;
  let totalTravelMins = 0;
  stops.forEach((s, idx) => {
    if (idx === 0) return;
    const mode = s.leg_mode ?? 'car';
    if (s.leg_distance_km && s.leg_duration_minutes) {
      totalKm += Number(s.leg_distance_km);
      totalTravelMins += Number(s.leg_duration_minutes);
    } else {
      const a = coordsOf(stops[idx - 1]);
      const b = coordsOf(s);
      if (a && b) {
        const est = estimateLeg(a, b, mode);
        totalKm += est.distanceKm;
        totalTravelMins += est.durationMinutes;
      }
    }
  });

  const prevStopForModal = editingStop
    ? editingStop.position > 0
      ? stops[editingStop.position - 1] ?? null
      : null
    : afterStop;

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">Multi-Stop Route &amp; Travel Modes</h2>
          <p className="text-xs text-muted-foreground">
            {stops.length} stops · {Math.max(0, stops.length - 1)} journeys
            {totalKm > 0 && ` · ~${Math.round(totalKm)} km`}
            {totalTravelMins > 0 && ` · ~${formatDurationMinutes(totalTravelMins)} travel time`}
          </p>
        </div>

        {!isClosed && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => openInsertAfter(null, stops[1]?.leg_mode ?? 'car')}
            >
              <Plus className="h-3.5 w-3.5" /> New Origin
            </Button>
            <Button
              size="sm"
              onClick={() => openInsertAfter(stops[stops.length - 1] ?? null, 'car')}
            >
              <Plus className="h-3.5 w-3.5" /> Add Stop at End
            </Button>
          </div>
        )}
      </div>

      {/* Interactive Map */}
      <RouteMap stops={stops} />

      {/* Stop-by-Stop Timeline with Mid-Route Insertion & Per-Leg Mode Selectors */}
      <div className="space-y-2">
        {stops.map((stop, idx) => {
          const prev = idx > 0 ? stops[idx - 1] : null;
          const mode = stop.leg_mode ?? 'car';
          const a = prev ? coordsOf(prev) : null;
          const b = coordsOf(stop);
          const est =
            prev && a && b
              ? {
                  distanceKm: Number(stop.leg_distance_km ?? estimateLeg(a, b, mode).distanceKm),
                  durationMinutes: Number(
                    stop.leg_duration_minutes ?? estimateLeg(a, b, mode).durationMinutes,
                  ),
                }
              : null;

          return (
            <div key={stop.id} className="space-y-2">
              {/* Inbound Leg Connector + Mid-Route Insert Button */}
              {prev && (
                <div className="ml-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-border bg-surface-muted/60 px-4 py-2.5 sm:ml-6">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      {prev.name} → {stop.name}:
                    </span>

                    {isClosed ? (
                      <Badge tone="indigo">{TRAVEL_MODE_META[mode].label}</Badge>
                    ) : (
                      <select
                        aria-label={`Travel mode from ${prev.name} to ${stop.name}`}
                        value={mode}
                        disabled={busyId === stop.id}
                        onChange={(e) =>
                          handleModeChange(stop, prev, e.target.value as TravelMode)
                        }
                        className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs font-semibold text-foreground focus:border-indigo-500 focus:outline-none cursor-pointer"
                      >
                        {TRAVEL_MODES.map((m) => (
                          <option key={m} value={m}>
                            {TRAVEL_MODE_META[m].label}
                          </option>
                        ))}
                      </select>
                    )}

                    {est && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="h-3.5 w-3.5" />~{formatDurationMinutes(est.durationMinutes)}{' '}
                        ({Math.round(est.distanceKm)} km)
                      </span>
                    )}

                    {stop.leg_notes && (
                      <span className="text-xs italic text-muted-foreground">
                        · {stop.leg_notes}
                      </span>
                    )}
                  </div>

                  {!isClosed && (
                    <button
                      type="button"
                      onClick={() => openInsertAfter(prev, mode)}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/10 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Insert stop between {prev.name} &amp; {stop.name}
                    </button>
                  )}
                </div>
              )}

              {/* Stop Card */}
              <Card className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                        idx === 0 || idx === stops.length - 1 ? 'bg-indigo-600' : 'bg-teal-600'
                      }`}
                    >
                      {idx + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-foreground">{stop.name}</h3>
                        {idx === 0 && <Badge tone="indigo">Origin</Badge>}
                        {idx === stops.length - 1 && idx > 0 && (
                          <Badge tone="indigo">Destination</Badge>
                        )}
                        {idx > 0 && idx < stops.length - 1 && (
                          <Badge tone="teal">Stop {idx}</Badge>
                        )}
                        {stop.stay_minutes !== null && stop.stay_minutes > 0 && (
                          <Badge tone="neutral">
                            Stay: {formatDurationMinutes(stop.stay_minutes)}
                          </Badge>
                        )}
                      </div>

                      {stop.place_label && (
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span className="truncate">{stop.place_label}</span>
                        </p>
                      )}

                      {(stop.arrive_at || stop.depart_at) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {stop.arrive_at &&
                            `Arrive: ${new Date(stop.arrive_at).toLocaleString([], {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}`}
                          {stop.arrive_at && stop.depart_at && ' · '}
                          {stop.depart_at &&
                            `Depart: ${new Date(stop.depart_at).toLocaleString([], {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}`}
                        </p>
                      )}

                      {stop.notes && (
                        <p className="mt-1.5 text-xs text-foreground/90">{stop.notes}</p>
                      )}
                    </div>
                  </div>

                  {/* Stop Actions */}
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setGuideStopName(stop.name)}
                      title="Places to visit & local food"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span className="text-xs">Guide</span>
                    </Button>

                    {!isClosed && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0 || busyId === stop.id}
                          onClick={() => handleMove(idx, -1)}
                          aria-label={`Move ${stop.name} earlier`}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === stops.length - 1 || busyId === stop.id}
                          onClick={() => handleMove(idx, 1)}
                          aria-label={`Move ${stop.name} later`}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditStop(stop)}
                          aria-label={`Edit ${stop.name}`}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground cursor-pointer"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={stops.length <= 2 || busyId === stop.id}
                          onClick={() => handleDelete(stop)}
                          aria-label={`Remove ${stop.name}`}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            </div>
          );
        })}
      </div>

      <StopModal
        open={modalOpen}
        onClose={closeModal}
        tripId={bundle.trip.id}
        tripStartDate={bundle.trip.start_date}
        tripEndDate={bundle.trip.end_date}
        tripTimeZone={bundle.trip.timezone}
        editingStop={editingStop}
        afterStop={afterStop}
        prevStopForEstimate={prevStopForModal}
        defaultMode={defaultMode}
        onSaved={refresh}
      />

      <StopSuggestionsModal
        stopName={guideStopName}
        open={Boolean(guideStopName)}
        onClose={() => setGuideStopName(null)}
      />
    </div>
  );
}

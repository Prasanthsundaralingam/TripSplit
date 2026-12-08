'use client';

import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { PlaceInput, type PlaceSelection } from '@/components/ui/PlaceInput';
import { Button } from '@/components/ui/Primitives';
import { AppError, rpcAddStop, rpcUpdateStop } from '@/lib/data/rpc';
import type { StopRecord } from '@/lib/data/types';
import {
  estimateLeg,
  TRAVEL_MODES,
  TRAVEL_MODE_META,
  type TravelMode,
} from '@/lib/travel';
import { isoToZonedDateTime, zonedDateTimeToIso } from '@/lib/timezone';

function toZonedDatetimeInput(iso: string | null, timeZone: string): string {
  if (!iso) return '';
  const { date, time } = isoToZonedDateTime(iso, timeZone);
  return date ? `${date}T${time}` : '';
}

function splitDatetimeLocal(val: string): { date: string; time: string } | null {
  if (!val || !val.includes('T')) return null;
  const [date, time] = val.split('T');
  if (!date) return null;
  return { date, time: (time || '00:00').slice(0, 5) };
}

interface StopModalProps {
  open: boolean;
  onClose: () => void;
  tripId: string;
  tripStartDate: string;
  tripEndDate: string;
  tripTimeZone?: string;
  editingStop: StopRecord | null;
  afterStop: StopRecord | null;
  prevStopForEstimate: StopRecord | null;
  defaultMode?: TravelMode;
  onSaved: () => Promise<void>;
}

export function StopModal(props: StopModalProps) {
  if (!props.open) return null;
  const formKey = props.editingStop
    ? `edit-${props.editingStop.id}-${props.editingStop.version}`
    : `add-${props.afterStop?.id ?? 'origin'}-${props.defaultMode ?? 'car'}`;
  return <StopModalInner key={formKey} {...props} />;
}

function StopModalInner({
  open,
  onClose,
  tripId,
  tripStartDate,
  tripEndDate,
  tripTimeZone = 'Asia/Kolkata',
  editingStop,
  afterStop,
  prevStopForEstimate,
  defaultMode = 'car',
  onSaved,
}: StopModalProps) {
  const isEditing = Boolean(editingStop);
  const isOrigin = isEditing ? editingStop!.position === 0 : afterStop === null;

  const [place, setPlace] = useState<PlaceSelection>(() =>
    editingStop
      ? {
          name: editingStop.name,
          place_label: editingStop.place_label,
          lat: editingStop.lat,
          lng: editingStop.lng,
        }
      : { name: '', place_label: null, lat: null, lng: null },
  );
  const [legMode, setLegMode] = useState<TravelMode>(
    () => editingStop?.leg_mode ?? defaultMode,
  );
  const [arriveAt, setArriveAt] = useState(() =>
    toZonedDatetimeInput(editingStop?.arrive_at ?? null, tripTimeZone),
  );
  const [departAt, setDepartAt] = useState(() =>
    toZonedDatetimeInput(editingStop?.depart_at ?? null, tripTimeZone),
  );
  const [stayHours, setStayHours] = useState(() =>
    editingStop && editingStop.stay_minutes !== null && editingStop.stay_minutes !== undefined
      ? String(Math.round((editingStop.stay_minutes / 60) * 10) / 10)
      : '',
  );
  const [stayTouched, setStayTouched] = useState(() =>
    Boolean(editingStop && editingStop.stay_minutes !== null && editingStop.stay_minutes !== undefined),
  );
  const [notes, setNotes] = useState(() => editingStop?.notes ?? '');
  const [legNotes, setLegNotes] = useState(() => editingStop?.leg_notes ?? '');
  const [saving, setSaving] = useState(false);

  const autoSyncStayHours = (nextArr: string, nextDep: string, touched: boolean) => {
    if (touched || !nextArr || !nextDep) return;
    const a = splitDatetimeLocal(nextArr);
    const b = splitDatetimeLocal(nextDep);
    if (!a || !b) return;
    const aMs = Date.parse(zonedDateTimeToIso(a.date, a.time, tripTimeZone));
    const bMs = Date.parse(zonedDateTimeToIso(b.date, b.time, tripTimeZone));
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && bMs >= aMs) {
      const hrs = Math.round(((bMs - aMs) / 3_600_000) * 10) / 10;
      setStayHours(String(hrs));
    }
  };

  const arrParts = splitDatetimeLocal(arriveAt);
  const depParts = splitDatetimeLocal(departAt);
  const dateBoundsError =
    arrParts && (arrParts.date < tripStartDate || arrParts.date > tripEndDate)
      ? `Arrival date (${arrParts.date}) is outside your trip dates (${tripStartDate} to ${tripEndDate}).`
      : depParts && (depParts.date < tripStartDate || depParts.date > tripEndDate)
        ? `Departure date (${depParts.date}) is outside your trip dates (${tripStartDate} to ${tripEndDate}).`
        : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!place.name.trim()) {
      toast.error('Please enter a stop name.');
      return;
    }

    if (dateBoundsError) {
      toast.error(dateBoundsError);
      return;
    }

    const arriveIso = arrParts
      ? zonedDateTimeToIso(arrParts.date, arrParts.time, tripTimeZone)
      : null;
    const departIso = depParts
      ? zonedDateTimeToIso(depParts.date, depParts.time, tripTimeZone)
      : null;
    if (arriveIso && departIso && departIso < arriveIso) {
      toast.error('Departure time cannot be earlier than arrival time.');
      return;
    }

    const parsedHours = stayHours.trim() ? Number(stayHours) : null;
    if (parsedHours !== null && (!Number.isFinite(parsedHours) || parsedHours < 0)) {
      toast.error('Duration of stay must be 0 or greater.');
      return;
    }
    const stayMinutes = parsedHours !== null ? Math.round(parsedHours * 60) : null;

    const est =
      !isOrigin &&
      prevStopForEstimate?.lat !== null &&
      prevStopForEstimate?.lat !== undefined &&
      prevStopForEstimate?.lng !== null &&
      prevStopForEstimate?.lng !== undefined &&
      place.lat !== null &&
      place.lng !== null
        ? estimateLeg(
            { lat: prevStopForEstimate.lat, lng: prevStopForEstimate.lng },
            { lat: place.lat, lng: place.lng },
            legMode,
          )
        : null;

    setSaving(true);
    try {
      if (editingStop) {
        await rpcUpdateStop({
          stopId: editingStop.id,
          expectedVersion: editingStop.version,
          patch: {
            name: place.name.trim(),
            place_label: place.place_label ?? '',
            lat: place.lat ?? '',
            lng: place.lng ?? '',
            arrive_at: arriveIso ?? '',
            depart_at: departIso ?? '',
            stay_minutes: stayMinutes ?? '',
            notes,
            ...(isOrigin
              ? {}
              : {
                  leg_mode: legMode,
                  leg_notes: legNotes,
                  ...(est
                    ? {
                        leg_distance_km: est.distanceKm,
                        leg_duration_minutes: est.durationMinutes,
                      }
                    : {}),
                }),
          },
        });
        toast.success(`Updated stop "${place.name.trim()}"`);
      } else {
        await rpcAddStop({
          tripId,
          afterStopId: afterStop?.id ?? null,
          stop: {
            name: place.name.trim(),
            place_label: place.place_label,
            lat: place.lat,
            lng: place.lng,
            arrive_at: arriveIso,
            depart_at: departIso,
            stay_minutes: stayMinutes,
            notes: notes.trim() || null,
            leg_mode: isOrigin ? null : legMode,
            leg_notes: isOrigin ? null : legNotes.trim() || null,
            leg_distance_km: est?.distanceKm ?? null,
            leg_duration_minutes: est?.durationMinutes ?? null,
          },
        });
        toast.success(
          afterStop
            ? `Added "${place.name.trim()}" after ${afterStop.name}`
            : `Inserted "${place.name.trim()}" as new starting point`,
        );
      }
      await onSaved();
      onClose();
    } catch (err) {
      if (err instanceof AppError && err.code === 'VERSION_CONFLICT') {
        toast.error('Another member just edited this stop. Reloaded latest route — please review.');
        await onSaved();
        onClose();
      } else {
        toast.error(err instanceof Error ? err.message : 'Could not save stop.');
      }
    } finally {
      setSaving(false);
    }
  };

  const modalTitle = isEditing
    ? `Edit Stop: ${editingStop!.name}`
    : afterStop
      ? `Insert Stop After ${afterStop.name}`
      : 'Insert New Origin Stop';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={modalTitle}
      subtitle="Changes sync live to everyone in the group."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <PlaceInput
          id="stop-place-input"
          label="Stop / City Name *"
          placeholder="e.g. Ajmer"
          required
          value={place}
          onChange={setPlace}
        />

        {!isOrigin && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">
              Travel Mode to Reach This Stop *
            </label>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {TRAVEL_MODES.map((m) => {
                const meta = TRAVEL_MODE_META[m];
                const active = legMode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setLegMode(m)}
                    className={`h-9 rounded-xl border px-2 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-border bg-surface text-foreground hover:bg-surface-muted'
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="arrive-at" className="mb-1 block text-xs font-medium">
                Planned Arrival (Optional)
              </label>
              <input
                id="arrive-at"
                type="datetime-local"
                min={`${tripStartDate}T00:00`}
                max={`${tripEndDate}T23:59`}
                value={arriveAt}
                onChange={(e) => {
                  const val = e.target.value;
                  setArriveAt(val);
                  autoSyncStayHours(val, departAt, stayTouched);
                }}
                className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="depart-at" className="mb-1 block text-xs font-medium">
                Planned Departure (Optional)
              </label>
              <input
                id="depart-at"
                type="datetime-local"
                min={`${tripStartDate}T00:00`}
                max={`${tripEndDate}T23:59`}
                value={departAt}
                onChange={(e) => {
                  const val = e.target.value;
                  setDepartAt(val);
                  autoSyncStayHours(arriveAt, val, stayTouched);
                }}
                className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <p className="text-[11px] text-muted-foreground">
            Allowed stop dates: <strong>{tripStartDate}</strong> to <strong>{tripEndDate}</strong>
          </p>

          {dateBoundsError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-2.5 text-xs font-medium text-red-800 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{dateBoundsError}</span>
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="stay-hours" className="mb-1 block text-xs font-medium">
              Duration of Stay in Hours (Optional)
            </label>
            <input
              id="stay-hours"
              type="number"
              min="0"
              step="0.5"
              value={stayHours}
              onChange={(e) => {
                setStayHours(e.target.value);
                setStayTouched(e.target.value.trim() !== '');
              }}
              placeholder="e.g. 24"
              className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          {!isOrigin && (
            <div>
              <label htmlFor="leg-notes" className="mb-1 block text-xs font-medium">
                Journey Notes (Train/Flight #)
              </label>
              <input
                id="leg-notes"
                type="text"
                maxLength={200}
                value={legNotes}
                onChange={(e) => setLegNotes(e.target.value)}
                placeholder="e.g. Shatabdi Exp 06:05"
                className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        <div>
          <label htmlFor="stop-notes" className="mb-1 block text-xs font-medium">
            Stop Notes &amp; Plans (Optional)
          </label>
          <textarea
            id="stop-notes"
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Check-in details, sights to visit, meeting point..."
            className="w-full rounded-xl border border-border bg-surface p-3 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {isEditing ? 'Save Changes' : 'Insert Stop'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

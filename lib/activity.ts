import { TRAVEL_MODE_META, type TravelMode } from '@/lib/travel';

/**
 * Render an activity_log row into a clear, human-readable sentence for the
 * Live Collaboration Feed. Pure and deterministic — zero I/O or side effects.
 */
export function describeActivity(
  verb: string,
  actorName: string,
  details: Record<string, unknown>,
  formatAmt: (minor: number) => string,
): string {
  const name = typeof details.name === 'string' ? details.name : '';
  const title = typeof details.title === 'string' ? details.title : '';
  const amt =
    typeof details.amount_minor === 'number' ? ` (${formatAmt(details.amount_minor)})` : '';

  switch (verb) {
    case 'trip.created':
      return `${actorName} created the trip`;
    case 'trip.demo_seeded':
      return 'Demo scenario initialized';
    case 'trip.updated': {
      const fields: string[] = [];
      if ('name' in details) fields.push('name');
      if ('start_date' in details || 'end_date' in details) fields.push('dates');
      if ('budget_minor' in details) fields.push('budget');
      return fields.length > 0
        ? `${actorName} updated trip settings (${fields.join(', ')})`
        : `${actorName} updated the trip settings`;
    }
    case 'trip.closed':
      return `${actorName} closed the trip for final settlement`;
    case 'trip.reopened':
      return `${actorName} reopened the trip`;
    case 'trip.code_regenerated':
      return `${actorName} rotated the trip invite code`;
    case 'member.joined':
      return details.custom_join_time
        ? `${name || actorName} joined via invite link (recorded actual join date)`
        : `${name || actorName} joined the trip via invite link`;
    case 'member.claimed':
      return `${name || actorName} linked their device`;
    case 'member.added':
      return `${actorName} added ${name} to the group`;
    case 'member.updated': {
      const patch =
        details.patch && typeof details.patch === 'object'
          ? (details.patch as Record<string, unknown>)
          : {};
      const isSelf = !name || name === actorName;
      if ('role' in patch) {
        const nextRole = patch.role === 'admin' ? 'Admin' : 'Member';
        return `${actorName} changed ${name || 'a member'}’s role to ${nextRole}`;
      }
      if ('joined_at' in patch && Object.keys(patch).length === 1) {
        return `${actorName} updated ${isSelf ? 'their' : `${name}’s`} join date/time`;
      }
      const changed: string[] = [];
      if ('upi_id' in patch) changed.push('UPI ID');
      if ('avatar_changed' in patch || 'avatar_url' in patch) changed.push('photo');
      if ('display_name' in patch) changed.push('name');
      if (isSelf) {
        return changed.length > 0
          ? `${actorName} updated their profile (${changed.join(', ')})`
          : `${actorName} updated their profile`;
      }
      return changed.length > 0
        ? `${actorName} updated ${name}’s profile (${changed.join(', ')})`
        : `${actorName} updated ${name}’s profile`;
    }
    case 'member.left':
      return `${actorName} marked ${name} as left early`;
    case 'member.returned':
      return `${actorName} marked ${name} as active again`;
    case 'member.unlinked':
      return `${actorName} unlinked ${name || 'a member'}’s device`;
    case 'stop.inserted':
      return `${actorName} added stop "${name}"`;
    case 'stop.mode_changed': {
      const rawMode = String(details.leg_mode ?? '') as TravelMode;
      const modeLabel = TRAVEL_MODE_META[rawMode]?.label ?? rawMode;
      return `${actorName} changed travel mode for "${name}" to ${modeLabel}`;
    }
    case 'stop.updated':
      return `${actorName} updated stop "${name}"`;
    case 'stop.moved':
      return `${actorName} reordered stop "${name}"`;
    case 'stop.deleted':
      return `${actorName} removed stop "${name}"`;
    case 'stop.restored':
      return `${actorName} restored stop "${name}"`;
    case 'expense.created':
      return `${actorName} added expense "${title}"${amt}`;
    case 'expense.updated':
      return `${actorName} edited expense "${title}"${amt}`;
    case 'expense.deleted':
      return `${actorName} deleted expense "${title}"${amt}`;
    case 'expense.restored':
      return `${actorName} restored expense "${title}"${amt}`;
    case 'payment.recorded':
      return `${actorName} recorded a settle-up payment${amt}`;
    case 'payment.deleted':
      return `${actorName} removed a recorded payment${amt}`;
    default: {
      const human = verb.replace(/[._]/g, ' ').trim();
      return `${actorName} performed ${human}`;
    }
  }
}

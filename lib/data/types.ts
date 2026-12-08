import type {
  ExpenseCategory,
  ISODate,
  ISODateTime,
  Minor,
  SplitScope,
  SplitType,
} from '@/lib/settlement';
import type { TravelMode } from '@/lib/travel';

export type MemberRole = 'admin' | 'member';
export type TripStatus = 'active' | 'closed';
export type PaymentMethod = 'cash' | 'upi' | 'bank' | 'card' | 'other';

export interface TripRecord {
  id: string;
  name: string;
  start_date: ISODate;
  end_date: ISODate;
  currency: string;
  currency_exponent: 0 | 2 | 3;
  timezone: string;
  join_code: string;
  status: TripStatus;
  closed_at: ISODateTime | null;
  closed_by: string | null;
  budget_minor: Minor | null;
  is_demo: boolean;
  demo_mode: 'guided' | 'completed' | null;
  version: number;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface MemberRecord {
  id: string;
  trip_id: string;
  display_name: string;
  role: MemberRole;
  joined_at: ISODateTime;
  left_at: ISODateTime | null;
  color: string;
  upi_id: string | null;
  avatar_url?: string | null;
  join_order: number;
  is_claimed: boolean;
  is_me: boolean;
  version: number;
}

export interface StopRecord {
  id: string;
  trip_id: string;
  position: number;
  name: string;
  place_label: string | null;
  lat: number | null;
  lng: number | null;
  arrive_at: ISODateTime | null;
  depart_at: ISODateTime | null;
  stay_minutes: number | null;
  notes: string | null;
  leg_mode: TravelMode | null;
  leg_notes: string | null;
  leg_duration_minutes: number | null;
  leg_distance_km: number | null;
  version: number;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface ExpenseSplitRecord {
  expense_id: string;
  trip_id: string;
  member_id: string;
  value: number | null;
  include_override: boolean;
}

export interface ExpenseRecord {
  id: string;
  trip_id: string;
  title: string;
  amount_minor: Minor;
  category: ExpenseCategory;
  occurred_on: ISODate;
  occurred_at: ISODateTime | null;
  paid_by: string;
  split_type: SplitType;
  split_scope: SplitScope;
  is_fixed: boolean;
  stop_id: string | null;
  notes: string | null;
  created_by: string;
  updated_by: string | null;
  version: number;
  created_at: ISODateTime;
  updated_at: ISODateTime;
  splits: ExpenseSplitRecord[];
}

export interface PaymentRecord {
  id: string;
  trip_id: string;
  from_member: string;
  to_member: string;
  amount_minor: Minor;
  paid_on: ISODate;
  method: PaymentMethod;
  note: string | null;
  created_by: string;
  version: number;
  created_at: ISODateTime;
}

export interface ActivityRecord {
  id: number;
  trip_id: string;
  actor_member_id: string | null;
  verb: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: ISODateTime;
}

export interface TripBundle {
  trip: TripRecord;
  me_member_id: string | null;
  members: MemberRecord[];
  stops: StopRecord[];
  expenses: ExpenseRecord[];
  payments: PaymentRecord[];
  activity: ActivityRecord[];
}

export interface TripPreviewMember {
  id: string;
  display_name: string;
  role: MemberRole;
  color: string;
  avatar_url?: string | null;
  joined_at: ISODateTime;
  left_at: ISODateTime | null;
  is_claimable: boolean;
}

export interface TripPreview {
  trip_id: string;
  name: string;
  start_date: ISODate;
  end_date: ISODate;
  currency: string;
  timezone?: string;
  status: TripStatus;
  is_demo: boolean;
  already_member_id: string | null;
  route: string[];
  members: TripPreviewMember[];
}

export interface PresencePeer {
  memberId: string;
  name: string;
  color: string;
  avatarUrl?: string | null;
  editingLabel?: string | null;
  onlineAt: string;
}

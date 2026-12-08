import type { User } from '@supabase/supabase-js';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

let inflightSessionPromise: Promise<User> | null = null;

/**
 * Ensures the browser has a valid anonymous (or linked) Supabase Auth session.
 * Deduplicates concurrent calls so React StrictMode never creates two users.
 */
export async function ensureAnonSession(): Promise<User> {
  const supabase = getSupabaseBrowserClient();

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session?.user) {
    return session.user;
  }

  if (inflightSessionPromise) {
    return inflightSessionPromise;
  }

  inflightSessionPromise = (async () => {
    try {
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error || !data.user) {
        throw new Error(
          error?.message ??
            'Could not create a guest session. Make sure Anonymous Sign-Ins are enabled in Supabase.',
        );
      }
      return data.user;
    } finally {
      inflightSessionPromise = null;
    }
  })();

  return inflightSessionPromise;
}

const DISPLAY_NAME_KEY = 'tripsplit.display_name.v1';

export function getSavedDisplayName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(DISPLAY_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setSavedDisplayName(name: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = name.trim();
  if (!trimmed) return;
  try {
    window.localStorage.setItem(DISPLAY_NAME_KEY, trimmed);
  } catch {
    // Ignore private-browsing storage quota errors
  }
}

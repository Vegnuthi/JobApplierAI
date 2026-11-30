// Supabase project used for optional login + sync.
// Both values are PUBLIC by design (safe to commit): data is protected by
// Row Level Security policies in supabase/schema.sql, not by hiding these.
// NEVER put the service_role / secret key here.
// Set SUPABASE_URL to '' to disable login (the app still works fully).

export const SUPABASE_URL = 'https://fgbnthgxjvctemifibvj.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_mJeG0mMy5BpKny42YJqXKw_DQM0cKKz';

// cloud.js — optional login (Supabase Auth) + sync (Supabase Postgres).
// Tables (see supabase/schema.sql), protected by Row Level Security so each user
// can only ever read/write their own rows:
//   profiles      → user_id, resume, updated_at
//   applications  → user_id, id, company, role, score, jd, match, tailored, letter, saved_at
// LLM API keys are never synced: they stay in the browser that entered them.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-config.js';

const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';
let sb = null;
let current = null; // { uid, email }

export const cloudEnabled = () => !!(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
const siteUrl = () => location.origin + location.pathname;

export async function initCloud(onUserChange, onPasswordRecovery) {
  if (!cloudEnabled()) return false;
  const { createClient } = await import(SDK);
  sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  sb.auth.onAuthStateChange((event, session) => {
    const next = session?.user ? { uid: session.user.id, email: session.user.email } : null;
    const changed = next?.uid !== current?.uid;
    current = next;
    // Supabase advises not to await other Supabase calls inside this callback — defer them.
    if (event === 'PASSWORD_RECOVERY') setTimeout(onPasswordRecovery, 0);
    if (changed) setTimeout(() => onUserChange(next), 0);
  });
  return true;
}

// ---------- auth ----------
function check({ data, error }) {
  if (error) throw error;
  return data;
}

export async function signIn(email, password) {
  check(await sb.auth.signInWithPassword({ email, password }));
  return {};
}

export async function signUp(email, password) {
  const data = check(await sb.auth.signUp({ email, password, options: { emailRedirectTo: siteUrl() } }));
  // With email confirmation on, an already-registered email comes back with no identities.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw Object.assign(new Error('exists'), { code: 'user_already_exists' });
  }
  return { needsConfirmation: !data.session };
}

export async function resetPassword(email) {
  check(await sb.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() }));
}

export async function updatePassword(password) {
  check(await sb.auth.updateUser({ password }));
}

export async function signOut() {
  await sb.auth.signOut();
}

export function authErrorMessage(err) {
  const map = {
    invalid_credentials: 'Wrong email or password.',
    email_not_confirmed: 'Please confirm your email first — check your inbox (and spam) for the link.',
    user_already_exists: 'An account with this email already exists — sign in instead.',
    email_exists: 'An account with this email already exists — sign in instead.',
    weak_password: 'Choose a stronger password (at least 6 characters).',
    email_address_invalid: 'That email address doesn’t look right.',
    validation_failed: 'Check your email and password and try again.',
    over_email_send_rate_limit: 'Too many emails sent recently. Wait a while and try again.',
    over_request_rate_limit: 'Too many attempts. Wait a few minutes and try again.',
    signup_disabled: 'New sign-ups are currently turned off.',
    same_password: 'Your new password must be different from the old one.',
  };
  if (map[err?.code]) return map[err.code];
  if (/fetch|network/i.test(err?.message || '')) return 'Network error — check your connection.';
  return err?.message || 'Something went wrong.';
}

// ---------- data ----------
const uid = () => {
  if (!current) throw new Error('Not signed in.');
  return current.uid;
};

export async function loadProfile() {
  const data = check(await sb.from('profiles').select('resume').eq('user_id', uid()).maybeSingle());
  return data || {};
}

export async function saveProfile({ resume }) {
  check(await sb.from('profiles').upsert({ user_id: uid(), resume, updated_at: new Date().toISOString() }));
}

export async function loadApplications() {
  const rows = check(await sb.from('applications').select('*').eq('user_id', uid()).order('saved_at', { ascending: false }).limit(50));
  return rows.map((r) => ({
    id: r.id,
    date: Date.parse(r.saved_at),
    jd: r.jd,
    company: r.company,
    role: r.role,
    match: r.match,
    tailored: r.tailored,
    letter: r.letter,
  }));
}

export async function saveApplication(entry) {
  check(await sb.from('applications').upsert({
    user_id: uid(),
    id: entry.id,
    company: entry.company || '',
    role: entry.role || '',
    score: entry.match ? entry.match.score : null,
    jd: entry.jd || '',
    match: entry.match || null,
    tailored: entry.tailored || null,
    letter: entry.letter || '',
    saved_at: new Date(entry.date).toISOString(),
  }));
}

export async function deleteApplication(id) {
  check(await sb.from('applications').delete().eq('user_id', uid()).eq('id', id));
}

export async function deleteAllApplications() {
  check(await sb.from('applications').delete().eq('user_id', uid()));
}

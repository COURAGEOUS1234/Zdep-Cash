import { supabase, SUPABASE_URL, SUPABASE_KEY } from "./supabase";
import { flushQueue, readQueue } from "./data";
import { purgeLocal } from "./localdata";
import { cancelReminders } from "./reminders";

// Where the password-reset email sends people. The web app works for everyone; the APK can't receive that link directly.
const WEB_URL: string = import.meta.env.VITE_WEB_URL ?? "https://zdep-cash.vercel.app";

export const MIN_PASSWORD = 8;

/** Creates a ZDEP Cash account (invite code required, checked on the server) and signs in. */
export async function signUp(email: string, password: string, code: string): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/cash-signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({ email: email.trim(), password, code }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Could not create the account (${res.status}).`);
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error("Account created. Sign in with your new email and password.");
}

export async function sendReset(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: WEB_URL });
  if (error) throw new Error(error.message);
}

export async function setNewPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

async function leave(): Promise<void> {
  await cancelReminders();
  await supabase.auth.signOut();
  purgeLocal(localStorage);
}

/**
 * Signs out and wipes this device's cached data for the account. Entries saved offline are synced first;
 * if that fails the person must confirm, because wiping would lose them.
 */
export async function signOutSafely(uid: string): Promise<boolean> {
  try { await flushQueue(uid); } catch { /* handled below */ }
  const left = readQueue(uid).length;
  if (left > 0 && !window.confirm(`${left} ${left === 1 ? "entry is" : "entries are"} saved on this phone but not synced yet. Signing out will delete ${left === 1 ? "it" : "them"}. Sign out anyway?`)) return false;
  await leave();
  return true;
}

/** Deletes the person's cash data (and the whole account if it was created in ZDEP Cash), then signs out here. */
export async function deleteMyAccount(): Promise<"account_deleted" | "data_deleted"> {
  const { data, error } = await supabase.rpc("cash_delete_my_account");
  if (error) throw new Error(error.message);
  await leave();
  return data as "account_deleted" | "data_deleted";
}

// ---- owner-only invite tools (the server checks cash_admins; the UI just hides them)
export interface Invite { id: string; label: string | null; uses: number; max_uses: number; expires_at: string | null; revoked: boolean; created_at: string }
export interface AdminStats { accounts: number; cash_only_accounts: number; entries: number; ai_calls_24h: number }

export async function isAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("cash_is_admin");
  return !error && data === true;
}
export async function newInvite(label: string, maxUses: number, days: number): Promise<string> {
  const { data, error } = await supabase.rpc("cash_admin_new_invite", { p_label: label || null, p_max_uses: maxUses, p_days: days });
  if (error) throw new Error(error.message);
  return String(data);
}
export async function listInvites(): Promise<Invite[]> {
  const { data, error } = await supabase.rpc("cash_admin_invites");
  if (error) throw new Error(error.message);
  return (data ?? []) as Invite[];
}
export async function revokeInvite(id: string): Promise<void> {
  const { error } = await supabase.rpc("cash_admin_revoke_invite", { p_id: id });
  if (error) throw new Error(error.message);
}
export async function adminStats(): Promise<AdminStats> {
  const { data, error } = await supabase.rpc("cash_admin_stats");
  if (error) throw new Error(error.message);
  return data as AdminStats;
}

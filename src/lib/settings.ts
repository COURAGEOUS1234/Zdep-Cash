import { supabase, DEMO } from "./supabase";
import { type Entry, uuid } from "./data";
import { dayKey } from "./analytics";

export interface Bill { id: string; name: string; amount_cents: number; category: string; day: number | null; lastLogged?: string }
export interface QuickAdd { id: string; label: string; kind: "in" | "out"; amount_cents: number; category: string; note: string }
export interface Planned { id: string; name: string; amount_cents: number; category: string; date: string | null } // date YYYY-MM-DD, null = sometime this month
export interface Rule { id: string; keyword: string; category: string }
export interface AppSettings {
  v: 1;
  bills: Bill[];
  planned: Planned[];
  est_mode: "pace" | "limit" | "none";
  budgets: Record<string, number>; // category -> monthly cents
  floor_cents: number | null;
  daily_cents: number | null;
  daily_exclude: string[];
  quick: QuickAdd[];
  rules: Rule[];
  remind: { on: boolean; time: string };
  bill_days_before: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  v: 1, bills: [], planned: [], est_mode: "pace", budgets: {}, floor_cents: null, daily_cents: null,
  daily_exclude: ["Utilities", "Rent", "Business", "Car repairs", "Farm & property", "Airtime & data"],
  quick: [], rules: [], remind: { on: true, time: "20:00" }, bill_days_before: 3,
};

const key = (uid: string) => `zdep-cash-settings:${uid}`;
const dirtyKey = (uid: string) => `zdep-cash-settings-dirty:${uid}`;
const norm = (s: Partial<AppSettings> | null | undefined): AppSettings => ({ ...DEFAULT_SETTINGS, ...(s ?? {}), remind: { ...DEFAULT_SETTINGS.remind, ...(s?.remind ?? {}) } });

export function cachedSettings(uid: string): AppSettings {
  try { return norm(JSON.parse(localStorage.getItem(key(uid)) ?? "null")); } catch { return norm(null); }
}

export async function loadSettings(uid: string): Promise<AppSettings> {
  const local = cachedSettings(uid);
  if (DEMO) return localStorage.getItem(key(uid)) ? local : DEMO_SETTINGS;
  if (localStorage.getItem(dirtyKey(uid))) { try { await saveSettings(uid, local); } catch { return local; } }
  const { data, error } = await supabase.from("personal_cash_settings").select("settings").maybeSingle();
  if (error) return local;
  const s = norm(data?.settings as Partial<AppSettings>);
  try { localStorage.setItem(key(uid), JSON.stringify(s)); } catch { /* ignore */ }
  return s;
}

export async function saveSettings(uid: string, s: AppSettings): Promise<boolean> {
  try { localStorage.setItem(key(uid), JSON.stringify(s)); localStorage.setItem(dirtyKey(uid), "1"); } catch { /* ignore */ }
  if (DEMO) return true;
  const { error } = await supabase.from("personal_cash_settings").upsert({ user_id: uid, settings: s, updated_at: new Date().toISOString() });
  if (error) return false;
  try { localStorage.removeItem(dirtyKey(uid)); } catch { /* ignore */ }
  return true;
}

export const newId = () => uuid().slice(0, 8);
export const monthKey = (d: Date) => dayKey(d).slice(0, 7);

/** A bill counts as paid this month if it was logged from the app, or an entry with its name, category and at least half its amount was logged this month. */
export function billPaid(b: Bill, entries: Entry[], now = new Date()): boolean {
  const m = monthKey(now);
  if (b.lastLogged === m) return true;
  const name = b.name.toLowerCase().split(/[\s(]/)[0];
  return entries.some((e) => e.kind === "out" && monthKey(new Date(e.occurred_at)) === m && (e.note ?? "").toLowerCase().includes(name) && e.category === b.category && e.amount_cents >= b.amount_cents * 0.5);
}

/** Days until this month's due date (negative = overdue). null when the bill has no fixed day. */
export function daysUntil(b: Bill, now = new Date()): number | null {
  if (!b.day) return null;
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const due = new Date(now.getFullYear(), now.getMonth(), Math.min(b.day, last));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

export function monthSpentBy(entries: Entry[], now = new Date()): Record<string, number> {
  const m = monthKey(now), out: Record<string, number> = {};
  for (const e of entries) if (e.kind === "out" && monthKey(new Date(e.occurred_at)) === m) out[e.category] = (out[e.category] ?? 0) + e.amount_cents;
  return out;
}

export function everydayToday(entries: Entry[], s: AppSettings, now = new Date()): number {
  const k = dayKey(now);
  return entries.filter((e) => e.kind === "out" && dayKey(new Date(e.occurred_at)) === k && !s.daily_exclude.includes(e.category)).reduce((t, e) => t + e.amount_cents, 0);
}

export function ruleCategory(note: string, rules: Rule[]): string | null {
  const n = note.toLowerCase();
  for (const r of rules) { const k = r.keyword.trim().toLowerCase(); if (k && n.includes(k)) return r.category; }
  return null;
}

const DEMO_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS, planned: [{ id: "p1", name: "Leo – mechanic labour", amount_cents: 46000, category: "Car repairs", date: null }], floor_cents: 5000, daily_cents: 1000, budgets: { Food: 6000, Entertainment: 2000 },
  bills: [
    { id: "d1", name: "Rates", amount_cents: 11000, category: "Utilities", day: new Date().getDate() + 2 },
    { id: "d2", name: "WiFi", amount_cents: 5000, category: "Airtime & data", day: 20 },
  ],
  quick: [
    { id: "q1", label: "Lunch $2", kind: "out", amount_cents: 200, category: "Food", note: "Lunch" },
    { id: "q2", label: "Dinner $3", kind: "out", amount_cents: 300, category: "Food", note: "Dinner" },
  ],
  rules: [{ id: "r1", keyword: "leo", category: "Car repairs" }],
};

// ---------------------------------------------------------------- forecast
export type Horizon = "month" | "30d" | "next_month";
export interface ForecastRow { key: string; name: string; when: string; sort: string; amount_cents: number; kind: "bill" | "planned" | "living"; ref?: Bill | Planned; overdue?: boolean }

const ymd = (d: Date) => dayKey(d);
export function horizonEnd(h: Horizon, now = new Date()): Date {
  if (h === "30d") return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30);
  if (h === "next_month") return new Date(now.getFullYear(), now.getMonth() + 2, 0);
  return new Date(now.getFullYear(), now.getMonth() + 1, 0);
}

/** Average everyday spending per day over the last 14 days (cents). */
export function everydayPace(entries: Entry[], s: AppSettings, now = new Date()): number {
  const from = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13));
  const t = entries.filter((e) => e.kind === "out" && !s.daily_exclude.includes(e.category) && ymd(new Date(e.occurred_at)) >= from).reduce((a, e) => a + e.amount_cents, 0);
  return Math.round(t / 14);
}

export function forecast(entries: Entry[], s: AppSettings, h: Horizon, now = new Date()): { rows: ForecastRow[]; days: number; end: Date; perDay: number } {
  const end = horizonEnd(h, now), today = ymd(now), endK = ymd(end), rows: ForecastRow[] = [];
  const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  for (const b of s.bills) {
    for (let m = 0; m < 3; m++) {
      const first = new Date(now.getFullYear(), now.getMonth() + m, 1);
      if (ymd(first) > endK) break;
      if (m === 0 && billPaid(b, entries, now)) continue;
      if (!b.day) { rows.push({ key: `${b.id}-${m}`, name: b.name, when: m === 0 ? "This month" : first.toLocaleDateString("en-GB", { month: "long" }), sort: m === 0 ? "9" + ymd(first) : ymd(new Date(first.getFullYear(), first.getMonth() + 1, 0)), amount_cents: b.amount_cents, kind: "bill", ref: b }); continue; }
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      const due = new Date(first.getFullYear(), first.getMonth(), Math.min(b.day, last)), k = ymd(due);
      if (k > endK) continue;
      rows.push({ key: `${b.id}-${m}`, name: b.name, when: k < today ? `Overdue (${fmt(due)})` : fmt(due), sort: k < today ? today : k, amount_cents: b.amount_cents, kind: "bill", ref: b, overdue: k < today });
    }
  }
  for (const p of s.planned) {
    if (p.date && p.date > endK) continue;
    rows.push({ key: p.id, name: p.name, when: p.date ? (p.date < today ? `Overdue (${fmt(new Date(p.date + "T12:00"))})` : fmt(new Date(p.date + "T12:00"))) : "No date yet", sort: p.date ? (p.date < today ? today : p.date) : "9", amount_cents: p.amount_cents, kind: "planned", ref: p, overdue: !!p.date && p.date < today });
  }
  rows.sort((a, b) => a.sort.localeCompare(b.sort));
  const days = Math.max(0, Math.round((new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000));
  const perDay = s.est_mode === "limit" && s.daily_cents ? s.daily_cents : s.est_mode === "none" ? 0 : everydayPace(entries, s, now);
  if (perDay > 0 && days > 0) rows.push({ key: "living", name: `Everyday spending (${s.est_mode === "limit" ? "my daily limit" : "my recent pace"}, ${days} days)`, when: "Daily", sort: "z", amount_cents: perDay * days, kind: "living" });
  return { rows, days, end, perDay };
}

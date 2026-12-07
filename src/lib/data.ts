import { supabase, DEMO } from "./supabase";

export type Kind = "in" | "out";
export interface Entry {
  id: string;
  client_id: string;
  kind: Kind;
  amount_cents: number;
  category: string;
  note: string | null;
  occurred_at: string; // ISO
  pending?: boolean; // saved on this device, not yet synced
}
export type NewEntry = Omit<Entry, "id" | "pending">;

const TABLE = "personal_cash_entries";
const COLS = "id,client_id,kind,amount_cents,category,note,occurred_at";

export const OUT_CATEGORIES = [
  "Food", "Groceries", "Transport", "Airtime & data", "Utilities", "Rent",
  "Health", "Family", "Business", "Church & giving", "Entertainment", "Other",
];
export const IN_CATEGORIES = ["Opening balance", "Withdrawal", "Salary", "Sale", "Gift", "Other"];

export function uuid(): string {
  return crypto.randomUUID();
}

export async function fetchAll(): Promise<Entry[]> {
  const out: Entry[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from(TABLE).select(COLS)
      .order("occurred_at", { ascending: false })
      .range(from, from + page - 1);
    if (error) throw error;
    out.push(...(data as Entry[]));
    if (!data || data.length < page) break;
  }
  return out;
}

// ---- Offline queue: cash gets spent where the signal is bad ----
const qKey = (uid: string) => `zdep-cash-queue:${uid}`;
export function readQueue(uid: string): NewEntry[] {
  try { return JSON.parse(localStorage.getItem(qKey(uid)) ?? "[]"); } catch { return []; }
}
function writeQueue(uid: string, q: NewEntry[]) {
  try { localStorage.setItem(qKey(uid), JSON.stringify(q)); } catch { /* storage full or blocked */ }
}

export async function addEntry(uid: string, e: NewEntry): Promise<{ entry: Entry; queued: boolean }> {
  if (DEMO) return { entry: { ...e, id: e.client_id }, queued: false };
  const { data, error } = await supabase.from(TABLE)
    .upsert(e, { onConflict: "user_id,client_id", ignoreDuplicates: false })
    .select(COLS).single();
  if (!error && data) return { entry: data as Entry, queued: false };
  if (!navigator.onLine || (error && /fetch|network/i.test(error.message))) {
    writeQueue(uid, [...readQueue(uid), e]);
    return { entry: { ...e, id: e.client_id, pending: true }, queued: true };
  }
  throw error ?? new Error("Could not save");
}

/** Push queued entries. Safe to repeat: (user_id, client_id) is unique. */
export async function flushQueue(uid: string): Promise<number> {
  const q = readQueue(uid);
  if (!q.length || DEMO) return 0;
  const { error } = await supabase.from(TABLE).upsert(q, { onConflict: "user_id,client_id", ignoreDuplicates: true });
  if (error) return 0;
  writeQueue(uid, []);
  return q.length;
}

export type EntryPatch = Partial<Pick<Entry, "kind" | "amount_cents" | "category" | "note" | "occurred_at">>;

export async function updateEntry(id: string, patch: EntryPatch): Promise<Entry> {
  const { data, error } = await supabase.from(TABLE).update(patch).eq("id", id).select(COLS).single();
  if (error) throw new Error(/fetch|network/i.test(error.message) ? "You're offline. Edit it again when you have signal." : error.message);
  return data as Entry;
}

export async function deleteEntry(id: string): Promise<void> {
  if (DEMO) return;
  const { error } = await supabase.from(TABLE).delete().eq("id", id);
  if (error) throw error;
}

/** Bulk insert for CSV imports, 500 rows per request. Returns rows saved. */
export async function addMany(entries: NewEntry[], onProgress?: (done: number) => void): Promise<Entry[]> {
  if (DEMO) return entries.map((e) => ({ ...e, id: e.client_id }));
  const saved: Entry[] = [];
  for (let i = 0; i < entries.length; i += 500) {
    const { data, error } = await supabase.from(TABLE)
      .upsert(entries.slice(i, i + 500), { onConflict: "user_id,client_id", ignoreDuplicates: true })
      .select(COLS);
    if (error) throw new Error(`Saved ${saved.length} of ${entries.length}. ${error.message}`);
    saved.push(...((data ?? []) as Entry[]));
    onProgress?.(saved.length);
  }
  return saved;
}

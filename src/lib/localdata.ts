import type { Entry } from "./data";

const PREFIX = "zdep-cash-";

type Store = Pick<Storage, "length" | "key" | "removeItem">;

/**
 * Removes the per-user data this device caches (offline queue, settings, pins, import rules).
 * Every such key is `zdep-cash-<name>:<userId>`. With keepUid, that user's keys stay and everyone else's go,
 * so a phone handed to someone else never shows or syncs the previous person's data.
 * Auth keys (`zdep-cash-auth…`) have no colon and are never touched here.
 */
export function purgeLocal(store: Store, keepUid?: string): number {
  const doomed: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k || !k.startsWith(PREFIX)) continue;
    const at = k.indexOf(":");
    if (at < 0) continue;
    if (keepUid && k.slice(at + 1) === keepUid) continue;
    doomed.push(k);
  }
  doomed.forEach((k) => store.removeItem(k));
  return doomed.length;
}

/** Spreadsheet-safe CSV of every entry. Text that starts with = + - @ is prefixed so Excel can't run it as a formula. */
export function entriesToCsv(entries: Pick<Entry, "occurred_at" | "kind" | "amount_cents" | "category" | "note">[]): string {
  const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = [["date", "type", "amount_usd", "category", "note"], ...entries.map((e) => [
    new Date(e.occurred_at).toISOString(), e.kind === "out" ? "spent" : "cash in", (e.amount_cents / 100).toFixed(2), safe(e.category), safe(e.note ?? ""),
  ])];
  return rows.map((r) => r.map(cell).join(",")).join("\n");
}

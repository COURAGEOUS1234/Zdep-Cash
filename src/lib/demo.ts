import type { Entry } from "./data";

// Sample ledger for VITE_DEMO=1 builds (screenshots/tests). Shown with a "Demo data" badge. Deterministic.
export function demoEntries(): Entry[] {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out: Entry[] = [];
  const today = new Date();
  const add = (daysAgo: number, hour: number, kind: "in" | "out", cents: number, category: string, note: string | null) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, hour, Math.floor(rnd() * 60));
    const id = `demo-${out.length}`;
    out.push({ id, client_id: id, kind, amount_cents: cents, category, note, occurred_at: d.toISOString() });
  };
  add(95, 9, "in", 30000, "Opening balance", null);
  for (let d = 94; d >= 0; d--) {
    if (d % 30 === 3) add(d, 10, "in", 25000, "Withdrawal", "ATM");
    if (rnd() < 0.85) add(d, 7, "out", 100 * (1 + Math.floor(rnd() * 3)), "Transport", "kombi");
    if (rnd() < 0.7) add(d, 13, "out", 150 + Math.floor(rnd() * 350), "Food", rnd() < 0.5 ? "lunch" : "sadza");
    if (d % 7 === 5) add(d, 17, "out", 1500 + Math.floor(rnd() * 2500), "Groceries", "OK Mart");
    if (d % 10 === 2) add(d, 19, "out", 500, "Airtime & data", "Econet bundle");
    if (d % 7 === 0) add(d, 10, "out", 1000, "Church & giving", "offering");
    if (rnd() < 0.12) add(d, 20, "out", 500 + Math.floor(rnd() * 1500), "Entertainment", "outing");
    if (d === 40 || d === 10) add(d, 15, "out", 3500, "Utilities", "ZESA tokens");
  }
  return out.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
}

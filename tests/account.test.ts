import { purgeLocal, entriesToCsv } from "../src/lib/localdata";
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) process.exitCode = 1; };

class Mem {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  set(k: string) { this.m.set(k, "x"); }
}
const mk = () => { const s = new Mem(); ["zdep-cash-queue:A", "zdep-cash-settings:A", "zdep-cash-pins:A", "zdep-cash-rules:A", "zdep-cash-queue:B", "zdep-cash-settings-dirty:B", "zdep-cash-auth", "zdep-cash-auth-code-verifier", "other:A", "theme"].forEach((k) => s.set(k)); return s; };

let s = mk();
ok(purgeLocal(s, "A") === 2, "keepUid=A removes only B's 2 keys");
ok(s.m.has("zdep-cash-queue:A") && s.m.has("zdep-cash-rules:A") && !s.m.has("zdep-cash-queue:B"), "A's data kept, B's gone");
s = mk();
ok(purgeLocal(s) === 6, "no keepUid (sign out) removes all 6 per-user keys");
ok(s.m.has("zdep-cash-auth") && s.m.has("zdep-cash-auth-code-verifier"), "auth keys never touched by purge");
ok(s.m.has("other:A") && s.m.has("theme"), "keys from other apps untouched");

const csv = entriesToCsv([
  { occurred_at: "2026-12-01T10:00:00Z", kind: "out", amount_cents: 350, category: "Food", note: 'Lunch, "big" one' },
  { occurred_at: "2026-12-02T10:00:00Z", kind: "in", amount_cents: 10000, category: "Salary", note: "=HYPERLINK(\"http://x\")" },
  { occurred_at: "2026-12-03T10:00:00Z", kind: "out", amount_cents: 5, category: "+cmd", note: null },
]).split("\n");
ok(csv[0] === '"date","type","amount_usd","category","note"', "csv header");
ok(csv[1].includes('"3.50"') && csv[1].includes('"Lunch, ""big"" one"'), "csv amount and quote escaping");
ok(csv[2].includes(`"'=HYPERLINK(`), "formula-looking note is defused");
ok(csv[3].includes(`"'+cmd"`) && csv[3].includes('"0.05"'), "formula-looking category defused, cents formatted");

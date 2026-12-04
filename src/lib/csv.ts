import Papa from "papaparse";
import type { Entry, Kind, NewEntry } from "./data";
import { dayKey } from "./analytics";

export type Row = Record<string, string>;
export interface Parsed { headers: string[]; rows: Row[]; delimiter: string }

export function parseCsv(text: string): Parsed {
  const r = Papa.parse<Row>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
  const headers = (r.meta.fields ?? []).filter(Boolean);
  return { headers, rows: r.data.filter((row) => Object.values(row).some((v) => String(v ?? "").trim())), delimiter: r.meta.delimiter };
}

export type DateFormat = "DMY" | "MDY" | "YMD";
export type SignRule = "negative_is_spending" | "positive_is_spending" | "all_spending" | "type_column" | "debit_credit";
export interface Mapping {
  date: string | null; amount: string | null; debit: string | null; credit: string | null;
  type: string | null; category: string | null; note: string | null;
  dateFormat: DateFormat; sign: SignRule;
}

const find = (headers: string[], re: RegExp) => headers.find((h) => re.test(h.toLowerCase())) ?? null;

/** Header-name guesses. Works with no network; AI can refine it. */
export function guessMapping(p: Parsed): Mapping {
  const h = p.headers;
  const debit = find(h, /^(debit|withdrawal|money out|paid out)s?\b/);
  const credit = find(h, /^(credit|deposit|money in|paid in)s?\b/);
  const split = !!(debit && credit);
  const date = find(h, /date|time|day|when/);
  const m: Mapping = {
    date,
    amount: split ? null : find(h, /amount|amt|value|total|price|cost|usd|\$/),
    debit: split ? debit : null, credit: split ? credit : null,
    type: find(h, /^(type|direction|in\/out|dr\/cr|kind|transaction type)$/),
    category: find(h, /categ|group|class|tag/),
    note: find(h, /desc|note|memo|detail|narr|item|payee|merchant|reference|particular|what/),
    dateFormat: guessDateFormat(p.rows.map((r) => r[date ?? ""] ?? "")),
    sign: "all_spending",
  };
  if (split) m.sign = "debit_credit";
  else if (m.type) m.sign = "type_column";
  else if (m.amount) {
    const anyNeg = p.rows.slice(0, 300).some((r) => (parseAmount(r[m.amount!]) ?? 0) < 0);
    m.sign = anyNeg ? "negative_is_spending" : "all_spending";
  }
  return m;
}

export function guessDateFormat(samples: string[]): DateFormat {
  let firstBig = false, secondBig = false, ymd = false;
  for (const s of samples.slice(0, 300)) {
    const m = s.trim().match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})/);
    if (!m) continue;
    if (m[1].length === 4) { ymd = true; continue; }
    if (Number(m[1]) > 12) firstBig = true;
    if (Number(m[2]) > 12) secondBig = true;
  }
  if (ymd) return "YMD";
  if (secondBig && !firstBig) return "MDY";
  return "DMY"; // Zimbabwe default; MDY only when the data proves it
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Returns a local Date at noon (or the given time), or null. */
export function parseDate(raw: string, fmt: DateFormat): Date | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  let y = 0, mo = 0, d = 0, hh = 12, mm = 0;
  const t = s.match(/(\d{1,2}):(\d{2})/);
  if (t) { hh = Number(t[1]); mm = Number(t[2]); }
  let m = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) {
    const a = +m[1], b = +m[2]; y = +m[3]; if (y < 100) y += 2000;
    if (fmt === "MDY") { mo = a; d = b; } else { d = a; mo = b; }
  } else if ((m = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{2,4})/))) {
    d = +m[1]; mo = MONTHS[m[2].slice(0, 4).toLowerCase()] ?? MONTHS[m[2].slice(0, 3).toLowerCase()]; y = +m[3]; if (y < 100) y += 2000;
  } else if ((m = s.match(/^([A-Za-z]{3,9})[\s-]+(\d{1,2}),?[\s-]+(\d{2,4})/))) {
    mo = MONTHS[m[1].slice(0, 4).toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = +m[3]; if (y < 100) y += 2000;
  } else return null;
  if (!mo || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(y, mo - 1, d, hh, mm);
  return dt.getMonth() === mo - 1 ? dt : null; // rejects 31/02
}

/** "$1,234.50", "(12.00)", "-5", "USD 3", "12-" → number (dollars), or null. */
export function parseAmount(raw: string | undefined): number | null {
  let s = String(raw ?? "").trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-\s*$/.test(s)) { neg = true; s = s.replace(/-\s*$/, ""); }
  if (/^\s*-/.test(s) || /^[A-Za-z$\s]*-/.test(s)) neg = true;
  if (/\bDR\b/i.test(s)) neg = true;
  s = s.replace(/[^0-9.,]/g, "");
  if (!s) return null;
  // "1.234,56" (comma decimal) vs "1,234.56"
  if (/,\d{1,2}$/.test(s) && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return neg ? -v : v;
}

export type RowStatus = "ok" | "duplicate" | "error";
export interface CleanRow {
  i: number; // source row number (1-based, excluding header)
  status: RowStatus;
  problem?: string;
  include: boolean;
  kind: Kind;
  cents: number;
  date: Date | null;
  rawCategory: string;
  category: string;
  note: string;
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ");
export const dupKey = (kind: Kind, cents: number, d: Date, note: string) => `${kind}|${cents}|${dayKey(d)}|${note.trim().toLowerCase()}`;

export function cleanRows(p: Parsed, m: Mapping, existing: Entry[], categoryFor: (raw: string, note: string, kind: Kind) => string): CleanRow[] {
  const seen = new Set(existing.map((e) => dupKey(e.kind, e.amount_cents, new Date(e.occurred_at), e.note ?? "")));
  const out: CleanRow[] = [];
  p.rows.forEach((r, idx) => {
    const note = norm(m.note ? r[m.note] ?? "" : "").slice(0, 200);
    const rawCategory = norm(m.category ? r[m.category] ?? "" : "");
    const date = m.date ? parseDate(r[m.date] ?? "", m.dateFormat) : null;
    let amount: number | null = null; let kind: Kind = "out";
    if (m.sign === "debit_credit") {
      const dr = parseAmount(m.debit ? r[m.debit] : ""); const cr = parseAmount(m.credit ? r[m.credit] : "");
      if (dr && Math.abs(dr) > 0) { amount = Math.abs(dr); kind = "out"; } else if (cr && Math.abs(cr) > 0) { amount = Math.abs(cr); kind = "in"; }
    } else {
      const v = parseAmount(m.amount ? r[m.amount] : "");
      if (v !== null) {
        amount = Math.abs(v);
        if (m.sign === "negative_is_spending") kind = v < 0 ? "out" : "in";
        else if (m.sign === "positive_is_spending") kind = v > 0 ? "out" : "in";
        else if (m.sign === "type_column") {
          const t = (m.type ? r[m.type] : "").toLowerCase();
          kind = /\b(in|credit|cr|income|deposit|received|receive|top.?up)\b/.test(t) ? "in" : "out";
        } else kind = "out";
      }
    }
    const cents = amount === null ? 0 : Math.round(amount * 100);
    let status: RowStatus = "ok"; let problem: string | undefined;
    if (!date) { status = "error"; problem = m.date ? `Can't read date “${(r[m.date] ?? "").slice(0, 24)}”` : "No date column"; }
    else if (date > new Date(Date.now() + 86400000)) { status = "error"; problem = "Date is in the future"; }
    else if (!cents) { status = "error"; problem = "No amount"; }
    else if (cents > 100000000) { status = "error"; problem = "Amount over $1,000,000"; }
    const category = categoryFor(rawCategory, note, kind);
    if (status === "ok" && date) {
      const k = dupKey(kind, cents, date, note);
      if (seen.has(k)) { status = "duplicate"; problem = "Already in your log or earlier in this file"; }
      seen.add(k);
    }
    out.push({ i: idx + 1, status, problem, include: status === "ok", kind, cents, date, rawCategory, category, note });
  });
  return out;
}

export function toNewEntries(rows: CleanRow[]): NewEntry[] {
  return rows.filter((r) => r.include && r.status !== "error" && r.date).map((r) => ({
    client_id: crypto.randomUUID(), kind: r.kind, amount_cents: r.cents, category: r.category.slice(0, 40) || "Other",
    note: r.note || null, occurred_at: r.date!.toISOString(),
  }));
}

// ---- remembered category rules (this phone) ----
export type Rules = Record<string, string>; // lowercased raw text → category
const rulesKey = (uid: string) => `zdep-cash-rules:${uid}`;
export function loadRules(uid: string): Rules { try { return JSON.parse(localStorage.getItem(rulesKey(uid)) ?? "{}"); } catch { return {}; } }
export function saveRules(uid: string, r: Rules) { try { localStorage.setItem(rulesKey(uid), JSON.stringify(r)); } catch { /* ignore */ } }
/** The text a category decision is keyed on: the file's own category if it has one, else the note. */
export const ruleText = (raw: string, note: string) => (raw || note).trim().toLowerCase().slice(0, 80);

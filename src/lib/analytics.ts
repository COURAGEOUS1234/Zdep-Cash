import type { Entry } from "./data";

export type ChartType = "bar" | "hbar" | "line" | "area" | "pie" | "stacked_bar" | "table";
export type GroupBy = "category" | "day" | "week" | "month" | "weekday" | "hour" | "note";
export type Metric = "sum" | "count" | "avg";
export type PeriodPreset = "7d" | "30d" | "90d" | "this_month" | "last_month" | "this_year" | "all";
export type Period = { preset: PeriodPreset } | { from: string; to: string };

export interface ChartSpec {
  title: string;
  chart: ChartType;
  metric: Metric;
  groupBy: GroupBy;
  seriesBy: "category" | "kind" | null;
  kind: "out" | "in" | "both";
  period: Period;
  categories: string[] | null;
  topN: number | null;
  sort: "value_desc" | "value_asc" | "label";
  explanation?: string;
}

export const CHART_TYPES: ChartType[] = ["bar", "hbar", "line", "area", "pie", "stacked_bar", "table"];
export const GROUP_BYS: GroupBy[] = ["category", "day", "week", "month", "weekday", "hour", "note"];
export const METRICS: Metric[] = ["sum", "count", "avg"];
export const PRESETS: PeriodPreset[] = ["7d", "30d", "90d", "this_month", "last_month", "this_year", "all"];
export const PRESET_LABEL: Record<PeriodPreset, string> = {
  "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", this_month: "This month",
  last_month: "Last month", this_year: "This year", all: "All time",
};

// ---------- money + dates ----------
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const money = (cents: number) => usd.format(cents / 100);
export const dollars = (v: number) => usd.format(v);
const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function resolvePeriod(p: Period, entries: Entry[], now = new Date()) {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  if ("from" in p) {
    const from = new Date(p.from + "T00:00:00");
    const to = addDays(new Date(p.to + "T00:00:00"), 1);
    return { from, to, label: `${p.from} – ${p.to}` };
  }
  switch (p.preset) {
    case "7d": return { from: addDays(today, -6), to: tomorrow, label: PRESET_LABEL["7d"] };
    case "30d": return { from: addDays(today, -29), to: tomorrow, label: PRESET_LABEL["30d"] };
    case "90d": return { from: addDays(today, -89), to: tomorrow, label: PRESET_LABEL["90d"] };
    case "this_month": return { from: new Date(today.getFullYear(), today.getMonth(), 1), to: tomorrow, label: PRESET_LABEL.this_month };
    case "last_month": return {
      from: new Date(today.getFullYear(), today.getMonth() - 1, 1),
      to: new Date(today.getFullYear(), today.getMonth(), 1), label: PRESET_LABEL.last_month,
    };
    case "this_year": return { from: new Date(today.getFullYear(), 0, 1), to: tomorrow, label: PRESET_LABEL.this_year };
    default: {
      const first = entries.reduce<Date | null>((m, e) => {
        const d = new Date(e.occurred_at); return !m || d < m ? d : m;
      }, null);
      return { from: startOfDay(first ?? today), to: tomorrow, label: PRESET_LABEL.all };
    }
  }
}

/** The same-length window just before the given one (for "vs previous" comparisons). */
export function previousWindow(from: Date, to: Date) {
  const days = Math.round((to.getTime() - from.getTime()) / 86400000);
  return { from: addDays(from, -days), to: from };
}

export function inWindow(entries: Entry[], from: Date, to: Date) {
  return entries.filter((e) => { const d = new Date(e.occurred_at); return d >= from && d < to; });
}

function groupKey(e: Entry, g: GroupBy): string {
  const d = new Date(e.occurred_at);
  switch (g) {
    case "category": return e.category;
    case "day": return dayKey(d);
    case "week": return dayKey(monday(d));
    case "month": return monthKey(d);
    case "weekday": return WEEKDAYS[(d.getDay() + 6) % 7];
    case "hour": return `${pad(d.getHours())}:00`;
    case "note": return (e.note ?? "").trim().toLowerCase() || "(no note)";
  }
}

function fillKeys(g: GroupBy, from: Date, to: Date): string[] | null {
  const keys: string[] = [];
  if (g === "weekday") return [...WEEKDAYS];
  if (g === "hour") return Array.from({ length: 24 }, (_, h) => `${pad(h)}:00`);
  if (g === "day") { for (let d = from; d < to && keys.length < 731; d = addDays(d, 1)) keys.push(dayKey(d)); return keys; }
  if (g === "week") { for (let d = monday(from); d < to && keys.length < 260; d = addDays(d, 7)) keys.push(dayKey(d)); return keys; }
  if (g === "month") {
    for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d < to && keys.length < 120; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) keys.push(monthKey(d));
    return keys;
  }
  return null;
}

export const isTimeGroup = (g: GroupBy) => g === "day" || g === "week" || g === "month" || g === "weekday" || g === "hour";

export interface ChartResult {
  rows: Array<Record<string, string | number>>;
  series: string[]; // empty → single "value" column
  periodLabel: string;
  matched: number; // entries counted
  totalCents: number;
}

export function runSpec(spec: ChartSpec, all: Entry[]): ChartResult {
  const { from, to, label } = resolvePeriod(spec.period, all);
  const cats = spec.categories?.map((c) => c.toLowerCase()) ?? null;
  const seriesBy = spec.kind === "both" && !spec.seriesBy ? "kind" : spec.seriesBy;
  const rows0 = inWindow(all, from, to).filter((e) =>
    (spec.kind === "both" || e.kind === spec.kind) && (!cats || cats.includes(e.category.toLowerCase())));

  // pass 1: totals, to decide which groups / series to keep
  const gTot = new Map<string, number>(); const sTot = new Map<string, number>();
  for (const e of rows0) {
    const g = groupKey(e, spec.groupBy);
    gTot.set(g, (gTot.get(g) ?? 0) + e.amount_cents);
    if (seriesBy) { const s = seriesBy === "kind" ? (e.kind === "in" ? "Cash in" : "Cash out") : e.category; sTot.set(s, (sTot.get(s) ?? 0) + e.amount_cents); }
  }
  const keepTop = (m: Map<string, number>, n: number) => new Set([...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k));
  const keepSeries = seriesBy ? keepTop(sTot, seriesBy === "kind" ? 2 : Math.min(spec.topN ?? 6, 8)) : null;
  const capGroups = !isTimeGroup(spec.groupBy) && spec.topN && gTot.size > spec.topN;
  const keepGroups = capGroups ? keepTop(gTot, spec.topN!) : null;

  // pass 2: aggregate
  const agg = new Map<string, Map<string, { sum: number; n: number }>>();
  for (const e of rows0) {
    let g = groupKey(e, spec.groupBy);
    if (keepGroups && !keepGroups.has(g)) g = "Other";
    let s = "value";
    if (seriesBy) {
      s = seriesBy === "kind" ? (e.kind === "in" ? "Cash in" : "Cash out") : e.category;
      if (keepSeries && !keepSeries.has(s)) s = "Other";
    }
    const m = agg.get(g) ?? new Map(); agg.set(g, m);
    const a = m.get(s) ?? { sum: 0, n: 0 }; a.sum += e.amount_cents; a.n += 1; m.set(s, a);
  }
  const series = seriesBy === "kind" ? ["Cash in", "Cash out"].filter((k) => keepSeries!.has(k)) : seriesBy ? [...(keepSeries ?? [])].concat(
    [...agg.values()].some((m) => m.has("Other")) ? ["Other"] : []) : [];
  const val = (a?: { sum: number; n: number }) => !a ? 0 :
    spec.metric === "count" ? a.n : spec.metric === "avg" ? Math.round(a.sum / a.n) / 100 : a.sum / 100;

  const keys = isTimeGroup(spec.groupBy) ? (fillKeys(spec.groupBy, from, to) ?? [...agg.keys()]) : [...agg.keys()];
  let rows = keys.map((k) => {
    const m = agg.get(k); const r: Record<string, string | number> = { label: k };
    if (seriesBy) { let t = 0; for (const s of series) { r[s] = val(m?.get(s)); t += Number(r[s]); } r.__total = t; }
    else { r.value = val(m?.get("value")); r.__total = r.value; }
    return r;
  });
  const sort = isTimeGroup(spec.groupBy) && spec.sort !== "value_desc" && spec.sort !== "value_asc" ? "label-keep" : spec.sort;
  if (sort === "value_desc") rows.sort((a, b) => Number(b.__total) - Number(a.__total));
  else if (sort === "value_asc") rows.sort((a, b) => Number(a.__total) - Number(b.__total));
  else if (sort === "label") rows.sort((a, b) => String(a.label).localeCompare(String(b.label)));
  if (rows.some((r) => r.label === "Other")) rows = [...rows.filter((r) => r.label !== "Other"), ...rows.filter((r) => r.label === "Other")];

  return { rows, series, periodLabel: label, matched: rows0.length, totalCents: rows0.reduce((t, e) => t + e.amount_cents, 0) };
}

export function shortLabel(label: string, g: GroupBy): string {
  if (g === "day" || g === "week") { const [, m, d] = label.split("-"); return d ? `${Number(d)}/${Number(m)}` : label; }
  if (g === "month") { const [y, m] = label.split("-"); return m ? new Date(Number(y), Number(m) - 1, 1).toLocaleString("en", { month: "short" }) + (g === "month" ? ` ${y.slice(2)}` : "") : label; }
  return label;
}

export const fmtMetric = (m: Metric, v: number) => (m === "count" ? String(v) : dollars(v));

// ---------- summary for the AI report (computed here; the model only reads it) ----------
export function summarize(all: Entry[], period: Period) {
  const { from, to, label } = resolvePeriod(period, all);
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000));
  const cur = inWindow(all, from, to);
  const prevW = previousWindow(from, to);
  const prev = inWindow(all, prevW.from, prevW.to);
  const out = cur.filter((e) => e.kind === "out"); const inn = cur.filter((e) => e.kind === "in");
  const sum = (xs: Entry[]) => xs.reduce((t, e) => t + e.amount_cents, 0);
  const byCat = new Map<string, { cents: number; n: number }>();
  for (const e of out) { const c = byCat.get(e.category) ?? { cents: 0, n: 0 }; c.cents += e.amount_cents; c.n++; byCat.set(e.category, c); }
  const prevCat = new Map<string, number>();
  for (const e of prev) if (e.kind === "out") prevCat.set(e.category, (prevCat.get(e.category) ?? 0) + e.amount_cents);
  const spent = sum(out);
  const wd = WEEKDAYS.map((d) => ({ day: d, spent: 0 }));
  for (const e of out) wd[(new Date(e.occurred_at).getDay() + 6) % 7].spent += e.amount_cents;
  const balance = all.reduce((t, e) => t + (e.kind === "in" ? e.amount_cents : -e.amount_cents), 0);
  return {
    period: label, from: dayKey(from), to: dayKey(addDays(to, -1)), days,
    cash_in_hand_now: money(balance),
    spent: money(spent), received: money(sum(inn)), expense_count: out.length,
    avg_spent_per_day: money(Math.round(spent / days)),
    previous_period_spent: money(sum(prev.filter((e) => e.kind === "out"))),
    by_category: [...byCat.entries()].sort((a, b) => b[1].cents - a[1].cents).map(([category, c]) => ({
      category, spent: money(c.cents), share_pct: spent ? Math.round((c.cents / spent) * 1000) / 10 : 0,
      count: c.n, previous_period: money(prevCat.get(category) ?? 0),
    })),
    by_weekday: wd.map((w) => ({ day: w.day, spent: money(w.spent) })),
    largest_expenses: [...out].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 8).map((e) => ({
      amount: money(e.amount_cents), category: e.category, date: dayKey(new Date(e.occurred_at)), note: e.note ?? "",
    })),
  };
}

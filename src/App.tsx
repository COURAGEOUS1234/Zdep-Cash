import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, DEMO } from "./lib/supabase";
import {
  type Entry, type Kind, OUT_CATEGORIES, IN_CATEGORIES, fetchAll, addEntry, flushQueue, deleteEntry, readQueue, uuid,
} from "./lib/data";
import {
  type ChartSpec, type PeriodPreset, PRESET_LABEL, money, dayKey, resolvePeriod, previousWindow, inWindow,
} from "./lib/analytics";
import { aiChart, aiInsights, type Insights } from "./lib/ai";
import { demoEntries } from "./lib/demo";
// Charts load only when Reports or AI is opened, so logging a spend stays fast on 3G.
const ChartCard = lazy(() => import("./components/ChartCard").then((m) => ({ default: m.ChartCard })));
const ImportFlow = lazy(() => import("./components/ImportFlow").then((m) => ({ default: m.ImportFlow })));

type Tab = "log" | "reports" | "ai";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (DEMO) { setSession({ user: { id: "demo", email: "demo@zdep" } } as unknown as Session); setReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!ready) return <div className="boot" />;
  return session ? <Tracker uid={session.user.id} email={session.user.email ?? ""} /> : <SignIn />;
}

// ---------------------------------------------------------------- sign in
function SignIn() {
  const [email, setEmail] = useState(""); const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw });
    if (error) setErr(error.message === "Invalid login credentials" ? "That email and password don't match a ZDEP account." : error.message);
    setBusy(false);
  }
  return (
    <main className="signin">
      <div className="brand"><Logo /> <span>ZDEP Cash</span></div>
      <h1>Know where your cash goes.</h1>
      <p className="muted">Log what you spend from your pocket, see the pattern, and let AI draw the charts you ask for.</p>
      <form className="card form" onSubmit={submit}>
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Password<input type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? "Signing in…" : "Sign in with ZDEP"}</button>
        <p className="muted small">Uses your ZDEP account. No account yet? <a href="https://cosmic-build-buddy.vercel.app/auth" target="_blank" rel="noreferrer">Create one on ZDEP</a>.</p>
      </form>
    </main>
  );
}

// ---------------------------------------------------------------- app shell
function Tracker({ uid, email }: { uid: string; email: string }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [tab, setTab] = useState<Tab>("log");
  const [toast, setToast] = useState("");
  const pinsKey = `zdep-cash-pins:${uid}`;
  const [pins, setPins] = useState<ChartSpec[]>(() => { try { return JSON.parse(localStorage.getItem(pinsKey) ?? "[]"); } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(pinsKey, JSON.stringify(pins)); } catch { /* ignore */ } }, [pins, pinsKey]);

  const flash = (m: string) => { setToast(m); window.setTimeout(() => setToast(""), 2600); };

  const load = useCallback(async () => {
    if (DEMO) { setEntries(demoEntries()); setLoading(false); return; }
    try {
      const synced = await flushQueue(uid);
      if (synced) flash(`Synced ${synced} saved ${synced === 1 ? "entry" : "entries"}`);
      const rows = await fetchAll();
      const queued = readQueue(uid).map((e) => ({ ...e, id: e.client_id, pending: true }));
      setEntries([...queued, ...rows]); setLoadErr("");
    } catch (e) {
      setLoadErr(navigator.onLine ? (e as Error).message : "You're offline. New entries are saved on this phone and sync later.");
    } finally { setLoading(false); }
  }, [uid]);
  useEffect(() => { load(); window.addEventListener("online", load); return () => window.removeEventListener("online", load); }, [load]);

  const balance = useMemo(() => entries.reduce((t, e) => t + (e.kind === "in" ? e.amount_cents : -e.amount_cents), 0), [entries]);
  const todaySpent = useMemo(() => {
    const k = dayKey(new Date());
    return entries.filter((e) => e.kind === "out" && dayKey(new Date(e.occurred_at)) === k).reduce((t, e) => t + e.amount_cents, 0);
  }, [entries]);

  async function onAdd(e: Omit<Entry, "id">) {
    const { entry, queued } = await addEntry(uid, e);
    setEntries((xs) => [entry, ...xs].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)));
    flash(queued ? "Saved on this phone. It syncs when you're back online." : `${e.kind === "out" ? "Spent" : "Added"} ${money(e.amount_cents)}`);
  }
  async function onDelete(x: Entry) {
    if (x.pending) { flash("Wait for this entry to sync before deleting it."); return; }
    if (!window.confirm(`Delete ${money(x.amount_cents)} ${x.category}? This can't be undone.`)) return;
    try { await deleteEntry(x.id); setEntries((xs) => xs.filter((y) => y.id !== x.id)); flash("Deleted"); }
    catch (e) { flash((e as Error).message); }
  }
  const togglePin = (s: ChartSpec) => setPins((ps) => ps.some((p) => p.title === s.title && JSON.stringify(p) === JSON.stringify(s))
    ? ps.filter((p) => JSON.stringify(p) !== JSON.stringify(s)) : [...ps, s]);

  return (
    <div className="shell">
      <header className="top">
        <div className="brand"><Logo /> <span>ZDEP Cash</span>{DEMO && <span className="tag warn">Demo data</span>}</div>
        <button className="link small" onClick={() => !DEMO && supabase.auth.signOut()} title={email}>Sign out</button>
      </header>

      <section className="hero">
        <p className="eyebrow">Cash in hand</p>
        <p className={`big ${balance < 0 ? "neg" : ""}`}>{money(balance)}</p>
        <p className="muted small">Spent today {money(todaySpent)}{balance < 0 && " · Below zero: log the cash you received or your opening balance"}</p>
      </section>

      {loadErr && <p className="banner">{loadErr}</p>}

      <main className="content">
        {loading ? <Skeleton /> :
          tab === "log" ? <LogTab uid={uid} entries={entries} onAdd={onAdd} onDelete={onDelete}
            onImported={(saved) => { setEntries((xs) => [...saved, ...xs].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))); flash(`Imported ${saved.length}`); }} /> :
          <Suspense fallback={<Skeleton />}>{tab === "reports" ? <ReportsTab entries={entries} pins={pins} setPins={setPins} /> :
          <AiTab entries={entries} pins={pins} togglePin={togglePin} />}</Suspense>}
      </main>

      <nav className="tabs" aria-label="Sections">
        {(["log", "reports", "ai"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t} onClick={() => setTab(t)}>
            <TabIcon t={t} /><span>{t === "log" ? "Log" : t === "reports" ? "Reports" : "AI charts"}</span>
          </button>
        ))}
      </nav>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- log
function LogTab({ uid, entries, onAdd, onDelete, onImported }: { uid: string; entries: Entry[]; onAdd: (e: Omit<Entry, "id">) => Promise<void>; onDelete: (e: Entry) => void; onImported: (saved: Entry[]) => void }) {
  const [importing, setImporting] = useState(false);
  const [kind, setKind] = useState<Kind>("out");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState(OUT_CATEGORIES[0]);
  const [custom, setCustom] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(dayKey(new Date()));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [limit, setLimit] = useState(40);

  const used = useMemo(() => [...new Set(entries.filter((e) => e.kind === kind).map((e) => e.category))], [entries, kind]);
  const cats = useMemo(() => [...new Set([...(kind === "out" ? OUT_CATEGORIES : IN_CATEGORIES), ...used])], [kind, used]);
  const recentNotes = useMemo(() => [...new Set(entries.filter((e) => e.kind === kind && e.category === category && e.note).map((e) => e.note!))].slice(0, 4), [entries, kind, category]);

  function switchKind(k: Kind) { setKind(k); setCategory((k === "out" ? OUT_CATEGORIES : IN_CATEGORIES)[0]); }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault(); setErr("");
    const cents = Math.round(parseFloat(amount.replace(/[^0-9.]/g, "")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) { setErr("Enter an amount above $0."); return; }
    if (cents > 100000000) { setErr("That's over $1,000,000. Check the amount."); return; }
    const cat = (category === "__new" ? custom.trim() : category).slice(0, 40);
    if (!cat) { setErr("Name the new category."); return; }
    const now = new Date();
    const when = date === dayKey(now) ? now : new Date(`${date}T12:00:00`);
    setBusy(true);
    try {
      await onAdd({ client_id: uuid(), kind, amount_cents: cents, category: cat, note: note.trim().slice(0, 200) || null, occurred_at: when.toISOString() });
      setAmount(""); setNote(""); setCustom(""); if (category === "__new") setCategory(cat);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const groups = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries.slice(0, limit)) { const k = dayKey(new Date(e.occurred_at)); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [entries, limit]);
  const today = dayKey(new Date()); const yest = dayKey(new Date(Date.now() - 86400000));

  return (
    <>
      {importing ? (
        <Suspense fallback={<Skeleton />}>
          <ImportFlow uid={uid} entries={entries} onImported={onImported} onClose={() => setImporting(false)} />
        </Suspense>
      ) : (<>
      <button className="btn ghost wide" onClick={() => setImporting(true)}>Import CSV</button>
      <form className="card form add" onSubmit={submit}>
        <div className="seg" role="radiogroup" aria-label="Type">
          <button type="button" role="radio" aria-checked={kind === "out"} className={kind === "out" ? "on out" : ""} onClick={() => switchKind("out")}>Spent</button>
          <button type="button" role="radio" aria-checked={kind === "in"} className={kind === "in" ? "on in" : ""} onClick={() => switchKind("in")}>Cash in</button>
        </div>
        <label className="amount"><span>$</span>
          <input inputMode="decimal" placeholder="0.00" aria-label="Amount in US dollars" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <div className="chips" role="radiogroup" aria-label="Category">
          {cats.map((c) => <button type="button" key={c} role="radio" aria-checked={category === c} className={category === c ? "on" : ""} onClick={() => setCategory(c)}>{c}</button>)}
          <button type="button" className={category === "__new" ? "on" : ""} onClick={() => setCategory("__new")}>+ New</button>
        </div>
        {category === "__new" && <input placeholder="Category name" value={custom} maxLength={40} onChange={(e) => setCustom(e.target.value)} />}
        <div className="noterow">
          <input placeholder="Note (optional): what or where" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} list="notes" />
          <datalist id="notes">{recentNotes.map((n) => <option key={n} value={n} />)}</datalist>
          <input type="date" aria-label="Date" value={date} max={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} />
        </div>
        {err && <p className="error">{err}</p>}
        <button className={`btn primary ${kind}`} disabled={busy}>{busy ? "Saving…" : kind === "out" ? "Log spending" : "Add cash in"}</button>
      </form>
      </>)}

      <section className="list">
        {!entries.length && <p className="empty">Nothing logged yet. Start with your opening balance under “Cash in”, then log each spend.</p>}
        {groups.map(([day, xs]) => {
          const net = xs.reduce((t, e) => t + (e.kind === "out" ? e.amount_cents : 0), 0);
          return (
            <div key={day} className="day">
              <h4><span>{day === today ? "Today" : day === yest ? "Yesterday" : new Date(day + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span>
                {net > 0 && <span className="muted">−{money(net)}</span>}</h4>
              {xs.map((e) => (
                <div key={e.id} className="item">
                  <div className="dot" data-kind={e.kind} />
                  <div className="grow"><b>{e.category}</b>{e.note && <span className="muted"> · {e.note}</span>}
                    {e.pending && <span className="tag">Not synced</span>}</div>
                  <span className={`amt ${e.kind}`}>{e.kind === "out" ? "−" : "+"}{money(e.amount_cents)}</span>
                  <button className="icon small" aria-label={`Delete ${e.category} ${money(e.amount_cents)}`} onClick={() => onDelete(e)}>
                    <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
                </div>
              ))}
            </div>
          );
        })}
        {entries.length > limit && <button className="btn ghost" onClick={() => setLimit(limit + 60)}>Show more</button>}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- reports
const REPORT_PRESETS: PeriodPreset[] = ["7d", "30d", "this_month", "last_month", "90d", "this_year", "all"];

function ReportsTab({ entries, pins, setPins }: { entries: Entry[]; pins: ChartSpec[]; setPins: (f: (p: ChartSpec[]) => ChartSpec[]) => void }) {
  const [preset, setPreset] = useState<PeriodPreset>("30d");
  const period = { preset };
  const { from, to } = resolvePeriod(period, entries);
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000));
  const cur = inWindow(entries, from, to).filter((e) => e.kind === "out");
  const pw = previousWindow(from, to);
  const prev = inWindow(entries, pw.from, pw.to).filter((e) => e.kind === "out");
  const spent = cur.reduce((t, e) => t + e.amount_cents, 0);
  const prevSpent = prev.reduce((t, e) => t + e.amount_cents, 0);
  const received = inWindow(entries, from, to).filter((e) => e.kind === "in").reduce((t, e) => t + e.amount_cents, 0);
  const byCat = new Map<string, number>(); for (const e of cur) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount_cents);
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];
  const delta = prevSpent ? Math.round(((spent - prevSpent) / prevSpent) * 100) : null;
  const trendGroup = days > 120 ? "month" : days > 31 ? "week" : "day";

  const [builtIn, setBuiltIn] = useState<Record<string, ChartSpec>>({});
  const base = (id: string, s: ChartSpec): ChartSpec => ({ ...s, ...(builtIn[id] ?? {}) });
  const choosePreset = (p: PeriodPreset) => { setPreset(p); setBuiltIn((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, { ...v, period: { preset: p } }]))); };
  const charts: Array<[string, ChartSpec]> = [
    ["dist", { title: "Where it went", chart: "pie", metric: "sum", groupBy: "category", seriesBy: null, kind: "out", period, categories: null, topN: 7, sort: "value_desc" }],
    ["trend", { title: "Spending over time", chart: "area", metric: "sum", groupBy: trendGroup, seriesBy: null, kind: "out", period, categories: null, topN: null, sort: "label" }],
    ["weekday", { title: "By day of the week", chart: "bar", metric: "sum", groupBy: "weekday", seriesBy: null, kind: "out", period, categories: null, topN: null, sort: "label" }],
    ["flow", { title: "Cash in vs cash out", chart: "bar", metric: "sum", groupBy: days > 62 ? "month" : "week", seriesBy: "kind", kind: "both", period, categories: null, topN: null, sort: "label" }],
    ["notes", { title: "Top things you pay for", chart: "hbar", metric: "sum", groupBy: "note", seriesBy: null, kind: "out", period, categories: null, topN: 8, sort: "value_desc" }],
  ];

  function exportCsv() {
    const rows = [["date", "type", "amount_usd", "category", "note"], ...inWindow(entries, from, to).map((e) =>
      [new Date(e.occurred_at).toISOString(), e.kind === "out" ? "spent" : "cash in", (e.amount_cents / 100).toFixed(2), e.category, e.note ?? ""])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `zdep-cash-${dayKey(from)}-to-${dayKey(new Date(to.getTime() - 1))}.csv`; a.click();
  }

  return (
    <>
      <div className="chips scroll" role="radiogroup" aria-label="Period">
        {REPORT_PRESETS.map((p) => <button key={p} role="radio" aria-checked={preset === p} className={preset === p ? "on" : ""} onClick={() => choosePreset(p)}>{PRESET_LABEL[p]}</button>)}
      </div>
      <div className="kpis">
        <Kpi label="Spent" value={money(spent)} sub={delta === null ? "No earlier period to compare" : `${delta > 0 ? "▲" : delta < 0 ? "▼" : "="} ${Math.abs(delta)}% vs previous ${days} days`} tone={delta !== null && delta > 0 ? "up" : "down"} />
        <Kpi label="Per day" value={money(Math.round(spent / days))} sub={`${cur.length} expenses over ${days} days`} />
        <Kpi label="Biggest category" value={top ? top[0] : "—"} sub={top ? `${money(top[1])} · ${Math.round((top[1] / spent) * 100)}%` : "No spending yet"} />
        <Kpi label="Cash in" value={money(received)} sub={received ? `Net ${money(received - spent)}` : "None logged"} />
      </div>
      <div className="grid">
        {charts.map(([id, s]) => (
          <ChartCard key={id} spec={base(id, s)} entries={entries} source="built-in"
            onChange={(n) => setBuiltIn((b) => ({ ...b, [id]: n }))} />
        ))}
        {pins.map((s, i) => (
          <ChartCard key={`pin${i}`} spec={s} entries={entries} source="ai" pinned
            onChange={(n) => setPins((ps) => ps.map((p, j) => (j === i ? n : p)))}
            onRemove={() => setPins((ps) => ps.filter((_, j) => j !== i))} />
        ))}
      </div>
      <button className="btn ghost wide" onClick={exportCsv}>Download {PRESET_LABEL[preset].toLowerCase()} as CSV</button>
    </>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "up" | "down" }) {
  return <div className="kpi"><p className="eyebrow">{label}</p><p className="val">{value}</p><p className={`small ${tone ?? ""}`}>{sub}</p></div>;
}

// ---------------------------------------------------------------- AI
const IDEAS = [
  "Where did my money go this month?",
  "Weekly spending by category for the last 3 months",
  "Which weekday do I spend most on food?",
  "Compare transport and groceries month by month this year",
  "My 10 biggest expenses lately as a table",
];

function AiTab({ entries, pins, togglePin }: { entries: Entry[]; pins: ChartSpec[]; togglePin: (s: ChartSpec) => void }) {
  const [prompt, setPrompt] = useState("");
  const [charts, setCharts] = useState<ChartSpec[]>([]);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [rPreset, setRPreset] = useState<PeriodPreset>("30d");
  const [report, setReport] = useState<Insights | null>(null);
  const [rBusy, setRBusy] = useState(false); const [rErr, setRErr] = useState("");

  const ctx = useMemo(() => {
    const dates = entries.map((e) => e.occurred_at).sort();
    return {
      categories: [...new Set(entries.map((e) => e.category))],
      firstDate: dates[0]?.slice(0, 10) ?? null, lastDate: dates[dates.length - 1]?.slice(0, 10) ?? null, count: entries.length,
    };
  }, [entries]);
  const isPinned = (s: ChartSpec) => pins.some((p) => JSON.stringify(p) === JSON.stringify(s));

  async function make(text: string) {
    if (!text.trim()) return;
    setBusy(true); setErr("");
    try { const s = await aiChart(text.trim(), ctx); setCharts((c) => [s, ...c]); setPrompt(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  async function writeReport() {
    setRBusy(true); setRErr("");
    try { setReport(await aiInsights(entries, { preset: rPreset }, ctx.categories)); }
    catch (e) { setRErr((e as Error).message); } finally { setRBusy(false); }
  }

  return (
    <>
      <form className="card form" onSubmit={(e) => { e.preventDefault(); make(prompt); }}>
        <h3>Ask for a chart</h3>
        <p className="muted small">AI picks the chart and layout. Every number comes from your own records, computed here.</p>
        <textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. how much do I spend on kombis each week?"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); make(prompt); } }} />
        <div className="chips">{IDEAS.map((i) => <button type="button" key={i} onClick={() => make(i)} disabled={busy}>{i}</button>)}</div>
        {err && <p className="error">{err}</p>}
        <button className="btn primary" disabled={busy || !prompt.trim()}>{busy ? "Drawing…" : "Make chart"}</button>
      </form>

      <div className="grid">
        {charts.map((s, i) => (
          <ChartCard key={i} spec={s} entries={entries} source="ai" pinned={isPinned(s)}
            onChange={(n) => setCharts((c) => c.map((x, j) => (j === i ? n : x)))}
            onAiAdjust={async (instr) => { const n = await aiChart(instr, ctx, s); setCharts((c) => c.map((x, j) => (j === i ? n : x))); }}
            onPin={() => togglePin(s)} onRemove={() => setCharts((c) => c.filter((_, j) => j !== i))} />
        ))}
      </div>

      <section className="card report">
        <h3>Spending report</h3>
        <p className="muted small">AI reads totals worked out from your entries and writes up the patterns, with charts to match.</p>
        <div className="row gap8 wrap">
          <select value={rPreset} onChange={(e) => setRPreset(e.target.value as PeriodPreset)} aria-label="Report period">
            {(["7d", "30d", "this_month", "last_month", "90d", "this_year"] as PeriodPreset[]).map((p) => <option key={p} value={p}>{PRESET_LABEL[p]}</option>)}
          </select>
          <button className="btn primary" onClick={writeReport} disabled={rBusy || !entries.length}>{rBusy ? "Writing…" : report ? "Rewrite report" : "Write my report"}</button>
        </div>
        {rErr && <p className="error">{rErr}</p>}
        {report && (
          <div className="insights">
            <p className="headline">{report.headline}</p>
            {report.findings.length > 0 && <><p className="eyebrow">What stands out</p><ul>{report.findings.map((f, i) => <li key={i}>{f}</li>)}</ul></>}
            {report.suggestions.length > 0 && <><p className="eyebrow">Worth trying</p><ul>{report.suggestions.map((f, i) => <li key={i}>{f}</li>)}</ul></>}
          </div>
        )}
      </section>
      {report && <div className="grid">{report.charts.map((s, i) => (
        <ChartCard key={`r${i}`} spec={s} entries={entries} source="ai" pinned={isPinned(s)} onPin={() => togglePin(s)}
          onChange={(n) => setReport((r) => r && { ...r, charts: r.charts.map((x, j) => (j === i ? n : x)) })} />
      ))}</div>}
    </>
  );
}

// ---------------------------------------------------------------- bits
function Skeleton() { return <div className="skeleton"><div /><div /><div /></div>; }
function Logo() {
  return <svg className="logo" viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="8" width="26" height="16" rx="3" /><circle cx="16" cy="16" r="4" /><path d="M7 12v8M25 12v8" /></svg>;
}
function TabIcon({ t }: { t: Tab }) {
  if (t === "log") return <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>;
  if (t === "reports") return <svg viewBox="0 0 24 24"><path d="M5 20V10M12 20V4M19 20v-7" /></svg>;
  return <svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z" /></svg>;
}

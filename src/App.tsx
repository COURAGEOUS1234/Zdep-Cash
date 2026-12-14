import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, DEMO } from "./lib/supabase";
import {
  type Entry, type Kind, OUT_CATEGORIES, IN_CATEGORIES, fetchAll, addEntry, flushQueue, deleteEntry, updateEntry, readQueue, uuid, type EntryPatch,
} from "./lib/data";
import {
  type ChartSpec, type PeriodPreset, PRESET_LABEL, money, dayKey, resolvePeriod, previousWindow, inWindow,
} from "./lib/analytics";
import { aiChart, aiInsights, type Insights } from "./lib/ai";
import { demoEntries } from "./lib/demo";
import { type AppSettings, type Bill, type Planned, type QuickAdd, cachedSettings, loadSettings, saveSettings, monthSpentBy, everydayToday, ruleCategory, monthKey, newId } from "./lib/settings";
import { reschedule } from "./lib/reminders";
import { SettingsTab, DueBills, DailyBar, ExpectedCard } from "./components/SettingsTab";
import { signUp, sendReset, setNewPassword, signOutSafely, MIN_PASSWORD } from "./lib/account";
import { purgeLocal } from "./lib/localdata";
// Charts load only when Reports or AI is opened, so logging a spend stays fast on 3G.
const ChartCard = lazy(() => import("./components/ChartCard").then((m) => ({ default: m.ChartCard })));
const ImportFlow = lazy(() => import("./components/ImportFlow").then((m) => ({ default: m.ImportFlow })));

type Tab = "log" | "reports" | "ai" | "settings";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    if (DEMO) { setSession({ user: { id: "demo", email: "demo@zdep" } } as unknown as Session); setReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((event, s) => { if (event === "PASSWORD_RECOVERY") setRecovery(true); setSession(s); });
    return () => data.subscription.unsubscribe();
  }, []);
  if (!ready) return <div className="boot" />;
  if (recovery && session) return <NewPassword onDone={() => setRecovery(false)} />;
  return session ? <Tracker uid={session.user.id} email={session.user.email ?? ""} /> : <SignIn />;
}

// ---------------------------------------------------------------- sign in / create account / reset
type AuthMode = "in" | "up" | "reset";
function SignIn() {
  const [mode, setMode] = useState<AuthMode>("in");
  const [email, setEmail] = useState(""); const [pw, setPw] = useState(""); const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [note, setNote] = useState("");
  const go = (m: AuthMode) => { setMode(m); setErr(""); setNote(""); };
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(""); setNote("");
    try {
      if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw });
        if (error) throw new Error(error.message === "Invalid login credentials" ? "That email and password don't match an account." : error.message);
      } else if (mode === "up") {
        if (pw.length < MIN_PASSWORD) throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
        await signUp(email, pw, code);
      } else {
        await sendReset(email);
        setNote("If that email has an account, a reset link is on its way. Open it on a phone or computer with internet.");
      }
    } catch (x) { setErr(x instanceof Error ? x.message : "Something went wrong. Try again."); }
    setBusy(false);
  }
  return (
    <main className="signin">
      <div className="brand"><Logo /> <span>ZDEP Cash</span></div>
      <h1>Know where your cash goes.</h1>
      <p className="muted">Log what you spend from your pocket, see the pattern, and let AI draw the charts you ask for. Your account and your cash log are yours alone.</p>
      <form className="card form" onSubmit={submit}>
        <h3>{mode === "in" ? "Sign in" : mode === "up" ? "Create your account" : "Reset your password"}</h3>
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        {mode !== "reset" && <label>Password<input type="password" autoComplete={mode === "up" ? "new-password" : "current-password"} required minLength={mode === "up" ? MIN_PASSWORD : undefined} value={pw} onChange={(e) => setPw(e.target.value)} /></label>}
        {mode === "up" && <label>Invite code<input autoCapitalize="characters" autoComplete="off" placeholder="XXXX-XXXX-XXXX" required value={code} onChange={(e) => setCode(e.target.value)} /></label>}
        {err && <p className="error" role="alert">{err}</p>}
        {note && <p className="muted small" role="status">{note}</p>}
        <button className="btn primary" disabled={busy}>{busy ? "Please wait…" : mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}</button>
        {mode === "in" && <p className="muted small"><button type="button" className="link small" onClick={() => go("reset")}>Forgot password?</button> · <button type="button" className="link small" onClick={() => go("up")}>Create an account</button></p>}
        {mode !== "in" && <p className="muted small"><button type="button" className="link small" onClick={() => go("in")}>Back to sign in</button></p>}
        {mode === "up" && <p className="muted small">New accounts need an invite code from the person who runs ZDEP Cash. Already on ZDEP? Sign in with that account.</p>}
      </form>
    </main>
  );
}

function NewPassword({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    if (pw.length < MIN_PASSWORD) { setErr(`Use a password of at least ${MIN_PASSWORD} characters.`); return; }
    setBusy(true);
    try { await setNewPassword(pw); onDone(); } catch (x) { setErr(x instanceof Error ? x.message : "Could not save the password."); }
    setBusy(false);
  }
  return (
    <main className="signin">
      <div className="brand"><Logo /> <span>ZDEP Cash</span></div>
      <h1>Choose a new password</h1>
      <form className="card form" onSubmit={submit}>
        <label>New password<input type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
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
  useEffect(() => { if (!DEMO) purgeLocal(localStorage, uid); }, [uid]);
  const pinsKey = `zdep-cash-pins:${uid}`;
  const [pins, setPins] = useState<ChartSpec[]>(() => { try { return JSON.parse(localStorage.getItem(pinsKey) ?? "[]"); } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(pinsKey, JSON.stringify(pins)); } catch { /* ignore */ } }, [pins, pinsKey]);

  const flash = (m: string, ms = 2600) => { setToast(m); window.setTimeout(() => setToast(""), ms); };
  const [settings, setSettingsState] = useState<AppSettings>(() => cachedSettings(uid));
  useEffect(() => { loadSettings(uid).then(setSettingsState); }, [uid]);
  async function setSettings(n: AppSettings) {
    setSettingsState(n);
    const ok = await saveSettings(uid, n);
    if (!ok) flash("Settings saved on this phone. They sync when you're back online.");
  }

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

  useEffect(() => { const t = window.setTimeout(() => { reschedule(settings, entries); }, 1500); return () => window.clearTimeout(t); }, [settings, entries]);

  function alertsFor(e: Omit<Entry, "id">): string[] {
    if (e.kind !== "out") return [];
    const out: string[] = [], now = new Date(), when = new Date(e.occurred_at);
    const after = balance - e.amount_cents;
    if (settings.floor_cents != null && after < settings.floor_cents) out.push(`Cash is below ${money(settings.floor_cents)}: ${money(after)} left`);
    const b = settings.budgets[e.category];
    if (b && monthKey(when) === monthKey(now)) {
      const before = monthSpentBy(entries, now)[e.category] ?? 0, a = before + e.amount_cents;
      if (before <= b && a > b) out.push(`Over your ${e.category} budget by ${money(a - b)}`);
      else if (before < b * 0.8 && a >= b * 0.8) out.push(`${Math.round((a / b) * 100)}% of your ${e.category} budget used (${money(a)} of ${money(b)})`);
    }
    if (settings.daily_cents && dayKey(when) === dayKey(now) && !settings.daily_exclude.includes(e.category)) {
      const before = everydayToday(entries, settings, now), a = before + e.amount_cents;
      if (before <= settings.daily_cents && a > settings.daily_cents) out.push(`Over today's ${money(settings.daily_cents)} limit`);
    }
    return out;
  }
  async function onAdd(e: Omit<Entry, "id">) {
    const warn = alertsFor(e);
    const { entry, queued } = await addEntry(uid, e);
    setEntries((xs) => [entry, ...xs].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)));
    const base = queued ? "Saved on this phone. It syncs when you're back online." : `${e.kind === "out" ? "Spent" : "Added"} ${money(e.amount_cents)}`;
    flash(warn.length ? `${base}. ⚠ ${warn.join(". ")}` : base, warn.length ? 6000 : 2600);
  }
  async function onLogPlanned(pl: Planned) {
    if (!window.confirm(`Log ${pl.name} ${money(pl.amount_cents)} as paid today? It moves from planned to your log.`)) return;
    await onAdd({ client_id: uuid(), kind: "out", amount_cents: pl.amount_cents, category: pl.category, note: pl.name, occurred_at: new Date().toISOString() });
    setSettings({ ...settings, planned: settings.planned.filter((x) => x.id !== pl.id) });
  }
  async function onPlan(pl: Planned) {
    await setSettings({ ...settings, planned: [...settings.planned, pl] });
    flash(`Expected: ${pl.name} ${money(pl.amount_cents)}. It's on your forecast and report site.`, 3600);
  }
  async function onDropPlanned(pl: Planned) {
    if (!window.confirm(`Remove ${pl.name}? Use this if it's no longer happening.`)) return;
    await setSettings({ ...settings, planned: settings.planned.filter((x) => x.id !== pl.id) });
  }
  async function onLogBill(b: Bill) {
    if (!window.confirm(`Log ${b.name} ${money(b.amount_cents)} as paid today?`)) return;
    await onAdd({ client_id: uuid(), kind: "out", amount_cents: b.amount_cents, category: b.category, note: b.name, occurred_at: new Date().toISOString() });
    setSettings({ ...settings, bills: settings.bills.map((x) => (x.id === b.id ? { ...x, lastLogged: monthKey(new Date()) } : x)) });
  }
  async function onDelete(x: Entry) {
    if (x.pending) { flash("Wait for this entry to sync before deleting it."); return; }
    if (!window.confirm(`Delete ${money(x.amount_cents)} ${x.category}? This can't be undone.`)) return;
    try { await deleteEntry(x.id); setEntries((xs) => xs.filter((y) => y.id !== x.id)); flash("Deleted"); }
    catch (e) { flash((e as Error).message); }
  }
  async function onEdit(x: Entry, patch: EntryPatch) {
    if (DEMO) { setEntries((xs) => xs.map((y) => (y.id === x.id ? { ...y, ...patch } : y))); return; }
    const saved = await updateEntry(x.id, patch);
    setEntries((xs) => xs.map((y) => (y.id === x.id ? saved : y)).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)));
    flash("Saved changes");
  }
  const togglePin = (s: ChartSpec) => setPins((ps) => ps.some((p) => p.title === s.title && JSON.stringify(p) === JSON.stringify(s))
    ? ps.filter((p) => JSON.stringify(p) !== JSON.stringify(s)) : [...ps, s]);

  return (
    <div className="shell">
      <header className="top">
        <div className="brand"><Logo /> <span>ZDEP Cash</span>{DEMO && <span className="tag warn">Demo data</span>}</div>
        <button className="link small" onClick={() => !DEMO && signOutSafely(uid)} title={email}>Sign out</button>
      </header>

      <section className="hero">
        <p className="eyebrow">Cash in hand</p>
        <p className={`big ${balance < 0 ? "neg" : ""}`}>{money(balance)}</p>
        <p className="muted small">Spent today {money(todaySpent)}{balance < 0 && " · Below zero: log the cash you received or your opening balance"}</p>
        {balance >= 0 && settings.floor_cents != null && balance < settings.floor_cents && <p className="lowcash">Below your {money(settings.floor_cents)} low-cash line</p>}
        {settings.daily_cents ? <DailyBar used={everydayToday(entries, settings)} limit={settings.daily_cents} /> : null}
      </section>

      {loadErr && <p className="banner">{loadErr}</p>}

      <main className="content">
        {loading ? <Skeleton /> :
          tab === "settings" ? <SettingsTab s={settings} setS={setSettings} entries={entries} balance={balance} onLogBill={onLogBill} onLogPlanned={onLogPlanned} email={email} /> :
          tab === "log" ? <LogTab uid={uid} entries={entries} settings={settings} onLogBill={onLogBill} onLogPlanned={onLogPlanned} onPlan={onPlan} onDropPlanned={onDropPlanned} balance={balance} onAdd={onAdd} onDelete={onDelete} onEdit={onEdit}
            onImported={(saved) => { setEntries((xs) => [...saved, ...xs].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))); flash(`Imported ${saved.length}`); }} /> :
          <Suspense fallback={<Skeleton />}>{tab === "reports" ? <ReportsTab entries={entries} pins={pins} setPins={setPins} /> :
          <AiTab entries={entries} pins={pins} togglePin={togglePin} />}</Suspense>}
      </main>

      <nav className="tabs" aria-label="Sections">
        {(["log", "reports", "ai", "settings"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t} onClick={() => setTab(t)}>
            <TabIcon t={t} /><span>{t === "log" ? "Log" : t === "reports" ? "Reports" : t === "ai" ? "AI charts" : "Settings"}</span>
          </button>
        ))}
      </nav>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- log
function LogTab({ uid, entries, settings, onLogBill, onLogPlanned, onPlan, onDropPlanned, balance, onAdd, onDelete, onEdit, onImported }: { uid: string; entries: Entry[]; settings: AppSettings; onLogBill: (b: Bill) => Promise<void>; onLogPlanned: (p: Planned) => Promise<void>; onPlan: (p: Planned) => Promise<void>; onDropPlanned: (p: Planned) => Promise<void>; balance: number; onAdd: (e: Omit<Entry, "id">) => Promise<void>; onDelete: (e: Entry) => void; onEdit: (e: Entry, p: EntryPatch) => Promise<void>; onImported: (saved: Entry[]) => void }) {
  const [importing, setImporting] = useState(false);
  const [kind, setKind] = useState<Kind | "plan">("out");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState(OUT_CATEGORIES[0]);
  const [custom, setCustom] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(dayKey(new Date()));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [limit, setLimit] = useState(40);

  const ck: Kind = kind === "in" ? "in" : "out";
  const used = useMemo(() => [...new Set(entries.filter((e) => e.kind === ck).map((e) => e.category))], [entries, ck]);
  const cats = useMemo(() => [...new Set([...(ck === "out" ? OUT_CATEGORIES : IN_CATEGORIES), ...used, ...(ck === "out" ? settings.rules.map((r) => r.category) : [])])], [ck, used, settings.rules]);
  const [catTouched, setCatTouched] = useState(false);
  function onNote(v: string) {
    setNote(v);
    if (ck === "out" && !catTouched) { const c = ruleCategory(v, settings.rules); if (c) setCategory(c); }
  }
  async function quickAdd(q: QuickAdd) {
    try { await onAdd({ client_id: uuid(), kind: q.kind, amount_cents: q.amount_cents, category: q.category, note: q.note || null, occurred_at: new Date().toISOString() }); }
    catch (e) { setErr((e as Error).message); }
  }
  const recentNotes = useMemo(() => [...new Set(entries.filter((e) => e.kind === ck && e.category === category && e.note).map((e) => e.note!))].slice(0, 4), [entries, ck, category]);

  function switchKind(k: Kind | "plan") {
    setKind(k); setCatTouched(false); setErr("");
    if ((k === "in") !== (kind === "in")) setCategory((k === "in" ? IN_CATEGORIES : OUT_CATEGORIES)[0]);
    const t = dayKey(new Date());
    setDate(k === "plan" ? "" : (date && date <= t ? date : t));
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault(); setErr("");
    const cents = Math.round(parseFloat(amount.replace(/[^0-9.]/g, "")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) { setErr("Enter an amount above $0."); return; }
    if (cents > 100000000) { setErr("That's over $1,000,000. Check the amount."); return; }
    const cat = (category === "__new" ? custom.trim() : category).slice(0, 40);
    if (!cat) { setErr("Name the new category."); return; }
    const now = new Date();
    if (kind === "plan") {
      const what = note.trim().slice(0, 60);
      if (!what) { setErr("Say what it's for, e.g. School fees or Leo – gearbox."); return; }
      if (date && date < dayKey(now)) { setErr("Pick today or a later date, or leave the date empty."); return; }
      setBusy(true);
      try {
        await onPlan({ id: newId(), name: what, amount_cents: cents, category: cat, date: date || null });
        setAmount(""); setNote(""); setCustom(""); setDate(""); setCatTouched(false); if (category === "__new") setCategory(cat);
      } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
      return;
    }
    if (!date) { setErr("Pick the date it was spent."); return; }
    const when = date === dayKey(now) ? now : new Date(`${date}T12:00:00`);
    setBusy(true);
    try {
      await onAdd({ client_id: uuid(), kind, amount_cents: cents, category: cat, note: note.trim().slice(0, 200) || null, occurred_at: when.toISOString() });
      setAmount(""); setNote(""); setCustom(""); setCatTouched(false); if (category === "__new") setCategory(cat);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [editing, setEditing] = useState<string | null>(null);
  const allCats = useMemo(() => [...new Set(entries.map((e) => e.category))].sort(), [entries]);
  const active = filtersActive(f);
  const shown = useMemo(() => (active ? applyFilters(entries, f) : entries), [entries, f, active]);
  const shownOut = useMemo(() => shown.reduce((t, e) => t + (e.kind === "out" ? e.amount_cents : 0), 0), [shown]);
  const shownIn = useMemo(() => shown.reduce((t, e) => t + (e.kind === "in" ? e.amount_cents : 0), 0), [shown]);

  const groups = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of shown.slice(0, limit)) { const k = dayKey(new Date(e.occurred_at)); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [shown, limit]);
  const today = dayKey(new Date()); const yest = dayKey(new Date(Date.now() - 86400000));

  return (
    <>
      {importing ? (
        <Suspense fallback={<Skeleton />}>
          <ImportFlow uid={uid} entries={entries} onImported={onImported} onClose={() => setImporting(false)} />
        </Suspense>
      ) : (<>
      <ExpectedCard planned={settings.planned} balance={balance} onLog={onLogPlanned} onDrop={onDropPlanned} onAdd={() => { switchKind("plan"); document.getElementById("addform")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
      <DueBills bills={settings.bills} planned={[]} entries={entries} daysBefore={settings.bill_days_before} onLog={onLogBill} onLogPlanned={onLogPlanned} />
      {settings.quick.length > 0 && (
        <div className="quick" aria-label="Quick add">
          <p className="eyebrow">Quick add</p>
          <div className="chips scroll">{settings.quick.map((q) => <button type="button" key={q.id} onClick={() => quickAdd(q)}>{q.label}</button>)}</div>
        </div>
      )}
      <button className="btn ghost wide" onClick={() => setImporting(true)}>Import CSV</button>
      <form className="card form add" id="addform" onSubmit={submit}>
        <div className="seg" role="radiogroup" aria-label="Type">
          <button type="button" role="radio" aria-checked={kind === "out"} className={kind === "out" ? "on out" : ""} onClick={() => switchKind("out")}>Spent</button>
          <button type="button" role="radio" aria-checked={kind === "in"} className={kind === "in" ? "on in" : ""} onClick={() => switchKind("in")}>Cash in</button>
          <button type="button" role="radio" aria-checked={kind === "plan"} className={kind === "plan" ? "on plan" : ""} onClick={() => switchKind("plan")}>Expected</button>
        </div>
        {kind === "plan" && <p className="muted small">A cost that's coming but not paid yet. It doesn't touch your cash now; it goes on your forecast and report site until you tap Log it.</p>}
        <label className="amount"><span>$</span>
          <input inputMode="decimal" placeholder="0.00" aria-label="Amount in US dollars" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <div className="chips" role="radiogroup" aria-label="Category">
          {cats.map((c) => <button type="button" key={c} role="radio" aria-checked={category === c} className={category === c ? "on" : ""} onClick={() => { setCategory(c); setCatTouched(true); }}>{c}</button>)}
          <button type="button" className={category === "__new" ? "on" : ""} onClick={() => { setCategory("__new"); setCatTouched(true); }}>+ New</button>
        </div>
        {category === "__new" && <input placeholder="Category name" value={custom} maxLength={40} onChange={(e) => setCustom(e.target.value)} />}
        <div className="noterow">
          <input placeholder={kind === "plan" ? "What for?" : "Note (optional): what or where"} aria-label={kind === "plan" ? "What it's for" : "Note"} value={note} maxLength={200} onChange={(e) => onNote(e.target.value)} list="notes" />
          <datalist id="notes">{recentNotes.map((n) => <option key={n} value={n} />)}</datalist>
          {kind === "plan"
            ? <input type="date" aria-label="Expected date (optional)" title="Expected date (leave empty if you don't know)" value={date} min={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} />
            : <input type="date" aria-label="Date" value={date} max={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} />}
        </div>
        {err && <p className="error">{err}</p>}
        <button className={`btn primary ${kind}`} disabled={busy}>{busy ? "Saving…" : kind === "out" ? "Log spending" : kind === "in" ? "Add cash in" : "Add expected cost"}</button>
      </form>
      </>)}

      <section className="list">
        {entries.length > 0 && <FilterBar f={f} setF={(n) => { setF(n); setLimit(40); }} cats={allCats} />}
        {active && <p className="muted small fsum">{shown.length} {shown.length === 1 ? "entry" : "entries"}{shownOut > 0 && <> · spent <b>{money(shownOut)}</b></>}{shownIn > 0 && <> · cash in <b>{money(shownIn)}</b></>}</p>}
        {active && !shown.length && <p className="empty">Nothing matches these filters.</p>}
        {!entries.length && <p className="empty">Nothing logged yet. Start with your opening balance under “Cash in”, then log each spend.</p>}
        {groups.map(([day, xs]) => {
          const net = xs.reduce((t, e) => t + (e.kind === "out" ? e.amount_cents : 0), 0);
          return (
            <div key={day} className="day">
              <h4><span>{day === today ? "Today" : day === yest ? "Yesterday" : new Date(day + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span>
                {net > 0 && <span className="muted">−{money(net)}</span>}</h4>
              {xs.map((e) => editing === e.id ? (
                <EditEntry key={e.id} entry={e} cats={allCats} onCancel={() => setEditing(null)}
                  onSave={async (p) => { await onEdit(e, p); setEditing(null); }} onDelete={() => onDelete(e)} />
              ) : (
                <div key={e.id} className="item">
                  <div className="dot" data-kind={e.kind} />
                  <button className="grow itembtn" aria-label={`Edit ${e.category} ${money(e.amount_cents)}`}
                    onClick={() => (e.pending ? alert("Wait for this entry to sync before editing it.") : setEditing(e.id))}>
                    <b>{e.category}</b>{e.note && <span className="muted"> · {e.note}</span>}
                    {e.pending && <span className="tag">Not synced</span>}</button>
                  <span className={`amt ${e.kind}`}>{e.kind === "out" ? "−" : "+"}{money(e.amount_cents)}</span>
                  <button className="icon small" aria-label={`Edit ${e.category} ${money(e.amount_cents)}`} disabled={e.pending} onClick={() => setEditing(e.id)}>
                    <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" /></svg></button>
                </div>
              ))}
            </div>
          );
        })}
        {shown.length > limit && <button className="btn ghost" onClick={() => setLimit(limit + 60)}>Show more</button>}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- search + filters
type DateRange = "all" | "today" | "7d" | "30d" | "this_month" | "last_month" | "custom";
interface Filters { q: string; kind: "" | Kind; category: string; range: DateRange; from: string; to: string; min: string; max: string }
const NO_FILTERS: Filters = { q: "", kind: "", category: "", range: "all", from: "", to: "", min: "", max: "" };
const RANGE_LABEL: Record<DateRange, string> = { all: "Any date", today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", this_month: "This month", last_month: "Last month", custom: "Pick dates" };
const filtersActive = (f: Filters) => JSON.stringify(f) !== JSON.stringify(NO_FILTERS);

function rangeKeys(f: Filters): [string, string] | null {
  const now = new Date(), t = dayKey(now), back = (n: number) => dayKey(new Date(now.getTime() - n * 86400000));
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  switch (f.range) {
    case "today": return [t, t];
    case "7d": return [back(6), t];
    case "30d": return [back(29), t];
    case "this_month": return [dayKey(first), t];
    case "last_month": return [dayKey(new Date(now.getFullYear(), now.getMonth() - 1, 1)), dayKey(new Date(first.getTime() - 86400000))];
    case "custom": return [f.from || "0000-01-01", f.to || "9999-12-31"];
    default: return null;
  }
}

function applyFilters(entries: Entry[], f: Filters): Entry[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  const r = rangeKeys(f);
  const min = f.min ? Math.round(parseFloat(f.min) * 100) : null, max = f.max ? Math.round(parseFloat(f.max) * 100) : null;
  return entries.filter((e) => {
    if (f.kind && e.kind !== f.kind) return false;
    if (f.category && e.category !== f.category) return false;
    if (r) { const k = dayKey(new Date(e.occurred_at)); if (k < r[0] || k > r[1]) return false; }
    if (min !== null && Number.isFinite(min) && e.amount_cents < min) return false;
    if (max !== null && Number.isFinite(max) && e.amount_cents > max) return false;
    if (words.length) {
      const hay = `${e.category} ${e.note ?? ""} ${(e.amount_cents / 100).toFixed(2)} ${e.kind === "in" ? "cash in income" : "spent"}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

function FilterBar({ f, setF, cats }: { f: Filters; setF: (f: Filters) => void; cats: string[] }) {
  const [more, setMore] = useState(false);
  const set = (p: Partial<Filters>) => setF({ ...f, ...p });
  const extra = [f.min, f.max, f.range === "custom" ? "x" : ""].some(Boolean);
  return (
    <div className="filters card">
      <div className="searchrow">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>
        <input type="search" placeholder="Search notes, categories or amounts" aria-label="Search entries" value={f.q} onChange={(e) => set({ q: e.target.value })} />
      </div>
      <div className="frow">
        <select aria-label="Type" value={f.kind} onChange={(e) => set({ kind: e.target.value as Filters["kind"] })}>
          <option value="">Spent and cash in</option><option value="out">Spent only</option><option value="in">Cash in only</option>
        </select>
        <select aria-label="Category" value={f.category} onChange={(e) => set({ category: e.target.value })}>
          <option value="">All categories</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select aria-label="Date" value={f.range} onChange={(e) => { set({ range: e.target.value as DateRange }); if (e.target.value === "custom") setMore(true); }}>
          {(Object.keys(RANGE_LABEL) as DateRange[]).map((r) => <option key={r} value={r}>{RANGE_LABEL[r]}</option>)}
        </select>
      </div>
      {(more || extra) && (
        <div className="frow">
          {f.range === "custom" && <>
            <label>From<input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></label>
            <label>To<input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></label>
          </>}
          <label>Min $<input inputMode="decimal" placeholder="0" value={f.min} onChange={(e) => set({ min: e.target.value.replace(/[^0-9.]/g, "") })} /></label>
          <label>Max $<input inputMode="decimal" placeholder="Any" value={f.max} onChange={(e) => set({ max: e.target.value.replace(/[^0-9.]/g, "") })} /></label>
        </div>
      )}
      <div className="row gap8">
        <button type="button" className="link small" onClick={() => setMore(!more)}>{more || extra ? "Fewer filters" : "More filters (amount, dates)"}</button>
        {filtersActive(f) && <button type="button" className="link small" onClick={() => { setF(NO_FILTERS); setMore(false); }}>Clear all</button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- edit an entry
function EditEntry({ entry, cats, onSave, onCancel, onDelete }: { entry: Entry; cats: string[]; onSave: (p: EntryPatch) => Promise<void>; onCancel: () => void; onDelete: () => void }) {
  const origDay = dayKey(new Date(entry.occurred_at));
  const [kind, setKind] = useState<Kind>(entry.kind);
  const [amount, setAmount] = useState((entry.amount_cents / 100).toFixed(2));
  const [category, setCategory] = useState(entry.category);
  const [note, setNote] = useState(entry.note ?? "");
  const [date, setDate] = useState(origDay);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const options = [...new Set([...(kind === "out" ? OUT_CATEGORIES : IN_CATEGORIES), ...cats, entry.category])];
  async function save(ev: React.FormEvent) {
    ev.preventDefault(); setErr("");
    const cents = Math.round(parseFloat(amount.replace(/[^0-9.]/g, "")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) { setErr("Enter an amount above $0."); return; }
    if (cents > 100000000) { setErr("That's over $1,000,000. Check the amount."); return; }
    const cat = category.trim().slice(0, 40);
    if (!cat) { setErr("Choose or type a category."); return; }
    const p: EntryPatch = {};
    if (kind !== entry.kind) p.kind = kind;
    if (cents !== entry.amount_cents) p.amount_cents = cents;
    if (cat !== entry.category) p.category = cat;
    const n = note.trim().slice(0, 200) || null;
    if (n !== (entry.note ?? null)) p.note = n;
    if (date !== origDay) p.occurred_at = new Date(`${date}T12:00:00`).toISOString();
    if (!Object.keys(p).length) { onCancel(); return; }
    setBusy(true);
    try { await onSave(p); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <form className="card form edit" onSubmit={save}>
      <div className="seg" role="radiogroup" aria-label="Type">
        <button type="button" role="radio" aria-checked={kind === "out"} className={kind === "out" ? "on out" : ""} onClick={() => setKind("out")}>Spent</button>
        <button type="button" role="radio" aria-checked={kind === "in"} className={kind === "in" ? "on in" : ""} onClick={() => setKind("in")}>Cash in</button>
      </div>
      <div className="frow">
        <label>Amount $<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></label>
        <label>Date<input type="date" value={date} max={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <label>Category<input list="edit-cats" value={category} maxLength={40} onChange={(e) => setCategory(e.target.value)} /></label>
      <datalist id="edit-cats">{options.map((c) => <option key={c} value={c} />)}</datalist>
      <label>Note<input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="What or where" /></label>
      {err && <p className="error">{err}</p>}
      <div className="row gap8 wrap">
        <button className={`btn primary ${kind}`} disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="link small del" onClick={onDelete} disabled={busy}>Delete entry</button>
      </div>
    </form>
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
  if (t === "settings") return <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>;
  if (t === "reports") return <svg viewBox="0 0 24 24"><path d="M5 20V10M12 20V4M19 20v-7" /></svg>;
  return <svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z" /></svg>;
}

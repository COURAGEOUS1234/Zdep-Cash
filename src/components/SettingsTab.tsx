import { useMemo, useState } from "react";
import { type Entry, OUT_CATEGORIES, IN_CATEGORIES } from "../lib/data";
import { money } from "../lib/analytics";
import { AccountCard, AdminCard } from "./AccountCards";
import { type AppSettings, type Bill, type Planned, type QuickAdd, type Rule, type Horizon, billPaid, daysUntil, monthSpentBy, newId, forecast, everydayPace } from "../lib/settings";
import { dayKey } from "../lib/analytics";
import { askPermission, testNotification, canNotify } from "../lib/reminders";

const toCents = (v: string) => { const n = Math.round(parseFloat(v.replace(/[^0-9.]/g, "")) * 100); return Number.isFinite(n) && n > 0 ? n : null; };
const dollars = (c: number | null | undefined) => (c ? (c / 100).toFixed(2).replace(/\.00$/, "") : "");

// ------------------------------------------------------------ shown on the Log tab
export function DailyBar({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / limit) * 100)), over = used > limit;
  return (
    <div className="daily" aria-label="Today's everyday spending">
      <div className="bar"><span className={over ? "over" : pct >= 80 ? "warn" : ""} style={{ width: `${pct}%` }} /></div>
      <p className="muted small">{over ? <>Over today's limit by <b>{money(used - limit)}</b></> : <><b>{money(limit - used)}</b> left of today's {money(limit)}</>}</p>
    </div>
  );
}

export function DueBills({ bills, planned, entries, daysBefore, onLog, onLogPlanned }: { bills: Bill[]; planned: Planned[]; entries: Entry[]; daysBefore: number; onLog: (b: Bill) => void; onLogPlanned: (p: Planned) => void }) {
  const today = dayKey(new Date());
  const soon = dayKey(new Date(Date.now() + Math.max(daysBefore, 0) * 86400000));
  const items = [
    ...bills.map((b) => ({ b, d: daysUntil(b) })).filter(({ b, d }) => !billPaid(b, entries) && (d === null ? new Date().getDate() >= 20 : d <= Math.max(daysBefore, 0)))
      .map(({ b, d }) => ({ id: b.id, name: b.name, amt: b.amount_cents, d, go: () => onLog(b) })),
    ...planned.filter((p) => p.date && p.date <= soon).map((p) => ({ id: p.id, name: p.name, amt: p.amount_cents, d: Math.round((Date.parse(p.date!) - Date.parse(today)) / 86400000), go: () => onLogPlanned(p) })),
  ].sort((x, y) => (x.d ?? 99) - (y.d ?? 99));
  if (!items.length) return null;
  return (
    <div className="card due">
      <p className="eyebrow">Due soon</p>
      {items.map(({ id, name, amt, d, go }) => (
        <div key={id} className="dueitem">
          <div className="grow"><b>{name}</b> <span className="muted">· {money(amt)}</span>
            <div className={`small ${d !== null && d < 0 ? "lowcash" : "muted"}`}>{d === null ? "Any time this month" : d < 0 ? `Overdue by ${-d} day${d === -1 ? "" : "s"}` : d === 0 ? "Due today" : `Due in ${d} day${d === 1 ? "" : "s"}`}</div></div>
          <button className="btn small" onClick={go}>Log it</button>
        </div>
      ))}
    </div>
  );
}

/** Every expected (planned) cost, always visible on the Log tab, with the cash left once they're all paid. */
export function ExpectedCard({ planned, balance, onLog, onDrop, onAdd }: { planned: Planned[]; balance: number; onLog: (p: Planned) => void; onDrop: (p: Planned) => void; onAdd: () => void }) {
  const [open, setOpen] = useState(false);
  if (!planned.length) return null;
  const today = dayKey(new Date());
  const sorted = [...planned].sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
  const total = planned.reduce((t, p) => t + p.amount_cents, 0), after = balance - total;
  const shown = open ? sorted : sorted.slice(0, 3);
  return (
    <div className="card due">
      <div className="row"><p className="eyebrow grow">Expected costs · {money(total)}</p><button type="button" className="link small" onClick={onAdd}>+ Add</button></div>
      <p className={`small ${after < 0 ? "lowcash" : "muted"}`}>{after < 0 ? `${money(-after)} short of covering them with the cash you have` : `${money(after)} left after paying them all`}</p>
      {shown.map((p) => (
        <div key={p.id} className="dueitem">
          <div className="grow"><b>{p.name}</b> <span className="muted">· {money(p.amount_cents)}</span>
            <div className={`small ${p.date && p.date < today ? "lowcash" : "muted"}`}>{p.date ? `${p.date < today ? "Was due " : ""}${new Date(p.date + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}` : "No date yet"} · {p.category}</div></div>
          <button type="button" className="link small del" aria-label={`Remove ${p.name}`} onClick={() => onDrop(p)}>Remove</button>
          <button className="btn small" onClick={() => onLog(p)}>Log it</button>
        </div>
      ))}
      {sorted.length > 3 && <button type="button" className="link small" onClick={() => setOpen(!open)}>{open ? "Show fewer" : `Show all ${sorted.length}`}</button>}
    </div>
  );
}

// ------------------------------------------------------------ settings tab
export function SettingsTab({ s, setS, entries, balance, onLogBill, onLogPlanned, email }: { email: string; s: AppSettings; setS: (n: AppSettings) => void; entries: Entry[]; balance: number; onLogBill: (b: Bill) => void; onLogPlanned: (p: Planned) => void }) {
  const cats = useMemo(() => [...new Set([...OUT_CATEGORIES, ...entries.filter((e) => e.kind === "out").map((e) => e.category), ...Object.keys(s.budgets)])].sort(), [entries, s.budgets]);
  const spent = useMemo(() => monthSpentBy(entries), [entries]);
  return (
    <>
      <datalist id="set-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>
      <Forecast s={s} setS={setS} entries={entries} balance={balance} onLogBill={onLogBill} onLogPlanned={onLogPlanned} />
      <PlannedList s={s} setS={setS} onLog={onLogPlanned} />
      <Bills s={s} setS={setS} entries={entries} />
      <Budgets s={s} setS={setS} spent={spent} />
      <Section title="Low-cash warning" sub="Warns you when a spend takes your cash below this line.">
        <MoneyField label="Warn me below $" value={s.floor_cents} onSave={(c) => setS({ ...s, floor_cents: c })} />
      </Section>
      <Section title="Daily spending limit" sub="A target for everyday spending, with a bar on the Log screen. Bills and the categories you tick below don't count.">
        <MoneyField label="Limit per day $" value={s.daily_cents} onSave={(c) => setS({ ...s, daily_cents: c })} />
        <p className="small muted">Don't count these categories:</p>
        <div className="chips">{cats.map((c) => {
          const on = s.daily_exclude.includes(c);
          return <button type="button" key={c} className={on ? "on" : ""} aria-pressed={on} onClick={() => setS({ ...s, daily_exclude: on ? s.daily_exclude.filter((x) => x !== c) : [...s.daily_exclude, c] })}>{c}</button>;
        })}</div>
      </Section>
      <QuickButtons s={s} setS={setS} />
      <Rules s={s} setS={setS} />
      <Reminders s={s} setS={setS} />
      <AccountCard email={email} entries={entries} />
      <AdminCard />
    </>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return <section className="card form set"><h3>{title}</h3>{sub && <p className="muted small">{sub}</p>}{children}</section>;
}

function MoneyField({ label, value, onSave }: { label: string; value: number | null; onSave: (c: number | null) => void }) {
  const [v, setV] = useState(dollars(value));
  const dirty = v !== dollars(value);
  return (
    <div className="setrow">
      <label className="grow">{label}<input inputMode="decimal" placeholder="Off" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9.]/g, ""))} /></label>
      <button type="button" className="btn small" disabled={!dirty} onClick={() => onSave(v ? toCents(v) : null)}>Save</button>
      {value != null && <button type="button" className="btn small ghost" onClick={() => { setV(""); onSave(null); }}>Turn off</button>}
    </div>
  );
}

function Bills({ s, setS, entries }: { s: AppSettings; setS: (n: AppSettings) => void; entries: Entry[] }) {
  const [edit, setEdit] = useState<Bill | null>(null);
  const total = s.bills.reduce((t, b) => t + b.amount_cents, 0);
  function save(b: Bill) { setS({ ...s, bills: s.bills.some((x) => x.id === b.id) ? s.bills.map((x) => (x.id === b.id ? b : x)) : [...s.bills, b] }); setEdit(null); }
  return (
    <Section title="Monthly bills" sub={`Reminders before each due date, and a Log it button when they're due. ${s.bills.length ? `${money(total)} a month in total.` : ""}`}>
      {s.bills.map((b) => edit?.id === b.id ? <BillForm key={b.id} b={edit} onSave={save} onCancel={() => setEdit(null)} /> : (
        <div key={b.id} className="setitem">
          <div className="grow"><b>{b.name}</b> <span className="muted">· {money(b.amount_cents)} · {b.category}</span>
            <div className="small muted">{b.day ? `Due on the ${ordinal(b.day)}` : "No fixed day"}{billPaid(b, entries) ? " · Paid this month" : ""}</div></div>
          <button type="button" className="link small" onClick={() => setEdit(b)}>Edit</button>
          <button type="button" className="link small del" onClick={() => window.confirm(`Remove ${b.name}?`) && setS({ ...s, bills: s.bills.filter((x) => x.id !== b.id) })}>Remove</button>
        </div>
      ))}
      {edit && !s.bills.some((x) => x.id === edit.id) ? <BillForm b={edit} onSave={save} onCancel={() => setEdit(null)} /> :
        !edit && <button type="button" className="btn ghost" onClick={() => setEdit({ id: newId(), name: "", amount_cents: 0, category: "Utilities", day: 1 })}>+ Add a bill</button>}
    </Section>
  );
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

function BillForm({ b, onSave, onCancel }: { b: Bill; onSave: (b: Bill) => void; onCancel: () => void }) {
  const [name, setName] = useState(b.name), [amt, setAmt] = useState(dollars(b.amount_cents)), [cat, setCat] = useState(b.category), [day, setDay] = useState(b.day ? String(b.day) : "");
  const [err, setErr] = useState("");
  function go() {
    const c = toCents(amt), d = day ? parseInt(day, 10) : null;
    if (!name.trim()) return setErr("Name the bill.");
    if (!c) return setErr("Enter an amount above $0.");
    if (d !== null && (!Number.isInteger(d) || d < 1 || d > 31)) return setErr("Due day must be 1 to 31, or blank.");
    if (!cat.trim()) return setErr("Choose a category.");
    onSave({ ...b, name: name.trim().slice(0, 60), amount_cents: c, category: cat.trim().slice(0, 40), day: d });
  }
  return (
    <div className="subform">
      <label>Bill<input value={name} maxLength={60} placeholder="e.g. WiFi" onChange={(e) => setName(e.target.value)} autoFocus /></label>
      <div className="frow">
        <label>Amount $<input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
        <label>Due day (1–31)<input inputMode="numeric" placeholder="None" value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, ""))} /></label>
      </div>
      <label>Category<input list="set-cats" value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} /></label>
      {err && <p className="error">{err}</p>}
      <div className="row gap8"><button type="button" className="btn primary small" onClick={go}>Save bill</button><button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

function Budgets({ s, setS, spent }: { s: AppSettings; setS: (n: AppSettings) => void; spent: Record<string, number> }) {
  const [cat, setCat] = useState(""), [amt, setAmt] = useState(""), [err, setErr] = useState("");
  const rows = Object.entries(s.budgets).sort((a, b) => a[0].localeCompare(b[0]));
  const month = new Date().toLocaleString("en-GB", { month: "long" });
  function add() {
    const c = toCents(amt);
    if (!cat.trim()) return setErr("Choose a category.");
    if (!c) return setErr("Enter an amount above $0.");
    setS({ ...s, budgets: { ...s.budgets, [cat.trim()]: c } }); setCat(""); setAmt(""); setErr("");
  }
  return (
    <Section title="Monthly budgets" sub={`A cap per category. You get a warning at 80% and when you go over. These also show on your report site.`}>
      {rows.map(([c, b]) => {
        const u = spent[c] ?? 0, pct = Math.min(100, Math.round((u / b) * 100));
        return (
          <div key={c} className="setitem col">
            <div className="row"><b className="grow">{c}</b>
              <button type="button" className="link small del" onClick={() => { const n = { ...s.budgets }; delete n[c]; setS({ ...s, budgets: n }); }}>Remove</button></div>
            <div className="bar"><span className={u > b ? "over" : pct >= 80 ? "warn" : ""} style={{ width: `${pct}%` }} /></div>
            <span className="small muted">{money(u)} of {money(b)} in {month}{u > b ? ` · over by ${money(u - b)}` : ""}</span>
          </div>
        );
      })}
      <div className="frow">
        <label>Category<input list="set-cats" value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} placeholder="e.g. Food" /></label>
        <label>Per month $<input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn ghost" onClick={add}>{s.budgets[cat.trim()] ? "Update budget" : "+ Add budget"}</button>
    </Section>
  );
}

function QuickButtons({ s, setS }: { s: AppSettings; setS: (n: AppSettings) => void }) {
  const [label, setLabel] = useState(""), [amt, setAmt] = useState(""), [cat, setCat] = useState(""), [note, setNote] = useState(""), [kind, setKind] = useState<"out" | "in">("out"), [err, setErr] = useState("");
  function add() {
    const c = toCents(amt);
    if (!c) return setErr("Enter an amount above $0.");
    if (!cat.trim()) return setErr("Choose a category.");
    const q: QuickAdd = { id: newId(), kind, amount_cents: c, category: cat.trim().slice(0, 40), note: note.trim().slice(0, 200), label: (label.trim() || `${note.trim() || cat.trim()} ${money(c).replace(".00", "")}`).slice(0, 30) };
    setS({ ...s, quick: [...s.quick, q] }); setLabel(""); setAmt(""); setNote(""); setErr("");
  }
  return (
    <Section title="Quick-add buttons" sub="One tap on the Log screen logs these for today.">
      {s.quick.map((q) => (
        <div key={q.id} className="setitem">
          <div className="grow"><b>{q.label}</b> <span className="muted">· {q.kind === "in" ? "Cash in" : "Spent"} {money(q.amount_cents)} · {q.category}{q.note ? ` · ${q.note}` : ""}</span></div>
          <button type="button" className="link small del" onClick={() => setS({ ...s, quick: s.quick.filter((x) => x.id !== q.id) })}>Remove</button>
        </div>
      ))}
      <div className="seg" role="radiogroup" aria-label="Type">
        <button type="button" role="radio" aria-checked={kind === "out"} className={kind === "out" ? "on out" : ""} onClick={() => setKind("out")}>Spent</button>
        <button type="button" role="radio" aria-checked={kind === "in"} className={kind === "in" ? "on in" : ""} onClick={() => setKind("in")}>Cash in</button>
      </div>
      <div className="frow">
        <label>Amount $<input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
        <label>Category<input list={kind === "out" ? "set-cats" : "in-cats"} value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} /></label>
      </div>
      <datalist id="in-cats">{IN_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
      <div className="frow">
        <label>Note<input value={note} maxLength={200} placeholder="e.g. Lunch" onChange={(e) => setNote(e.target.value)} /></label>
        <label>Button text<input value={label} maxLength={30} placeholder="Automatic" onChange={(e) => setLabel(e.target.value)} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn ghost" onClick={add}>+ Add button</button>
    </Section>
  );
}

function Rules({ s, setS }: { s: AppSettings; setS: (n: AppSettings) => void }) {
  const [kw, setKw] = useState(""), [cat, setCat] = useState(""), [err, setErr] = useState("");
  function add() {
    if (!kw.trim()) return setErr("Type a word to look for.");
    if (!cat.trim()) return setErr("Choose a category.");
    const r: Rule = { id: newId(), keyword: kw.trim().slice(0, 30), category: cat.trim().slice(0, 40) };
    setS({ ...s, rules: [...s.rules.filter((x) => x.keyword.toLowerCase() !== r.keyword.toLowerCase()), r] }); setKw(""); setCat(""); setErr("");
  }
  return (
    <Section title="Category rules" sub="When a note contains the word, the category is picked for you. Tapping a category yourself always wins.">
      {s.rules.map((r) => (
        <div key={r.id} className="setitem">
          <div className="grow">Note has <b>“{r.keyword}”</b> → <b>{r.category}</b></div>
          <button type="button" className="link small del" onClick={() => setS({ ...s, rules: s.rules.filter((x) => x.id !== r.id) })}>Remove</button>
        </div>
      ))}
      <div className="frow">
        <label>If the note has<input value={kw} maxLength={30} placeholder="e.g. Leo" onChange={(e) => setKw(e.target.value)} /></label>
        <label>Use category<input list="set-cats" value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn ghost" onClick={add}>+ Add rule</button>
    </Section>
  );
}

function Reminders({ s, setS }: { s: AppSettings; setS: (n: AppSettings) => void }) {
  const [msg, setMsg] = useState("");
  const native = canNotify();
  async function toggle(on: boolean) {
    if (on && native && !(await askPermission())) { setMsg("Notifications are blocked. Allow them for ZDEP Cash in your phone's settings."); return; }
    setS({ ...s, remind: { ...s.remind, on } });
  }
  return (
    <Section title="Reminders" sub={native ? "Phone notifications for bills and an evening nudge to log your spending." : "Phone notifications work in the Android app. Here, due bills show at the top of the Log screen."}>
      <label className="switch"><input type="checkbox" checked={s.remind.on} onChange={(e) => toggle(e.target.checked)} /> Daily reminder to log spending (skipped if you've already logged that day)</label>
      <div className="frow">
        <label>Reminder time<input type="time" value={s.remind.time} onChange={(e) => e.target.value && setS({ ...s, remind: { ...s.remind, time: e.target.value } })} /></label>
        <label>Warn about bills (days before)<select value={s.bill_days_before} onChange={(e) => setS({ ...s, bill_days_before: Number(e.target.value) })}>
          {[0, 1, 2, 3, 5, 7].map((n) => <option key={n} value={n}>{n === 0 ? "Only on the day" : `${n} day${n === 1 ? "" : "s"}`}</option>)}</select></label>
      </div>
      {native && <button type="button" className="btn ghost" onClick={async () => { try { await testNotification(); setMsg("Test sent. It arrives in a few seconds."); } catch (e) { setMsg((e as Error).message); } }}>Send a test notification</button>}
      {msg && <p className="small muted">{msg}</p>}
    </Section>
  );
}

// ------------------------------------------------------------ forecast + planned expenses
const HORIZONS: [Horizon, string][] = [["month", "End of this month"], ["30d", "Next 30 days"], ["next_month", "End of next month"]];

function Forecast({ s, setS, entries, balance, onLogBill, onLogPlanned }: { s: AppSettings; setS: (n: AppSettings) => void; entries: Entry[]; balance: number; onLogBill: (b: Bill) => void; onLogPlanned: (p: Planned) => void }) {
  const [h, setH] = useState<Horizon>("month");
  const f = useMemo(() => forecast(entries, s, h), [entries, s, h]);
  let run = balance; const total = f.rows.reduce((t, r) => t + r.amount_cents, 0), endCash = balance - total;
  const firstShort = (() => { let c = balance; for (const r of f.rows) { c -= r.amount_cents; if (c < 0) return r; } return null; })();
  return (
    <section className="card form set fc">
      <h3>Forecast</h3>
      <p className="muted small">What's coming against the {money(balance)} you have now: monthly bills, planned expenses and everyday spending.</p>
      <div className="chips">{HORIZONS.map(([k, l]) => <button type="button" key={k} className={h === k ? "on" : ""} onClick={() => setH(k)}>{l}</button>)}</div>
      <div className="fctiles">
        <div><span>Cash now</span><b>{money(balance)}</b></div>
        <div><span>Coming up</span><b>{money(total)}</b></div>
        <div><span>{endCash < 0 ? "Short by" : "Left over"}</span><b className={endCash < 0 ? "neg" : "pos"}>{money(Math.abs(endCash))}</b></div>
      </div>
      {f.rows.length === 0 ? <p className="muted small">Nothing coming up. Add bills or planned expenses below.</p> : (
        <div className="fclist">
          {f.rows.map((r) => {
            run -= r.amount_cents;
            return (
              <div key={r.key} className={`fcrow ${r.kind}`}>
                <div className="grow"><b>{r.name}</b><div className={`small ${r.overdue ? "lowcash" : "muted"}`}>{r.when}{r.kind === "planned" ? " · planned" : r.kind === "bill" ? " · monthly bill" : " · estimate"}</div></div>
                <div className="fcamt"><span>{money(r.amount_cents)}</span><span className={`small ${run < 0 ? "lowcash" : "muted"}`}>{money(run)} left</span></div>
                {r.kind === "bill" && r.ref && <button type="button" className="link small" onClick={() => onLogBill(r.ref as Bill)}>Log it</button>}
                {r.kind === "planned" && r.ref && <button type="button" className="link small" onClick={() => onLogPlanned(r.ref as Planned)}>Log it</button>}
              </div>
            );
          })}
        </div>
      )}
      {firstShort && <p className="lowcash">Your cash runs out at “{firstShort.name}”.</p>}
      <label>Estimate everyday spending with<select value={s.est_mode} onChange={(e) => setS({ ...s, est_mode: e.target.value as AppSettings["est_mode"] })}>
        <option value="pace">My recent pace ({money(everydayPace(entries, s))} a day, last 14 days)</option>
        <option value="limit" disabled={!s.daily_cents}>My daily limit{s.daily_cents ? ` (${money(s.daily_cents)} a day)` : " (set one below)"}</option>
        <option value="none">Don't include it</option>
      </select></label>
    </section>
  );
}

function PlannedList({ s, setS, onLog }: { s: AppSettings; setS: (n: AppSettings) => void; onLog: (p: Planned) => void }) {
  const [edit, setEdit] = useState<Planned | null>(null);
  const total = s.planned.reduce((t, p) => t + p.amount_cents, 0);
  const sorted = [...s.planned].sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
  function save(p: Planned) { setS({ ...s, planned: s.planned.some((x) => x.id === p.id) ? s.planned.map((x) => (x.id === p.id ? p : x)) : [...s.planned, p] }); setEdit(null); }
  return (
    <Section title="Planned expenses" sub={`One-off costs you know are coming: repairs, school fees, a trip. Add them as they come up; Log it moves them into your log when paid.${s.planned.length ? ` ${money(total)} planned.` : ""}`}>
      {sorted.map((p) => edit?.id === p.id ? <PlannedForm key={p.id} p={edit} onSave={save} onCancel={() => setEdit(null)} /> : (
        <div key={p.id} className="setitem">
          <div className="grow"><b>{p.name}</b> <span className="muted">· {money(p.amount_cents)} · {p.category}</span>
            <div className="small muted">{p.date ? new Date(p.date + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "No date yet"}</div></div>
          <button type="button" className="link small" onClick={() => onLog(p)}>Log it</button>
          <button type="button" className="link small" onClick={() => setEdit(p)}>Edit</button>
          <button type="button" className="link small del" onClick={() => window.confirm(`Remove ${p.name}? Use this if it's no longer happening.`) && setS({ ...s, planned: s.planned.filter((x) => x.id !== p.id) })}>Remove</button>
        </div>
      ))}
      {edit && !s.planned.some((x) => x.id === edit.id) ? <PlannedForm p={edit} onSave={save} onCancel={() => setEdit(null)} /> :
        !edit && <button type="button" className="btn ghost" onClick={() => setEdit({ id: newId(), name: "", amount_cents: 0, category: "Other", date: null })}>+ Add a planned expense</button>}
    </Section>
  );
}

function PlannedForm({ p, onSave, onCancel }: { p: Planned; onSave: (p: Planned) => void; onCancel: () => void }) {
  const [name, setName] = useState(p.name), [amt, setAmt] = useState(dollars(p.amount_cents)), [cat, setCat] = useState(p.category), [date, setDate] = useState(p.date ?? "");
  const [err, setErr] = useState("");
  function go() {
    const c = toCents(amt);
    if (!name.trim()) return setErr("Say what it's for.");
    if (!c) return setErr("Enter an amount above $0.");
    if (!cat.trim()) return setErr("Choose a category.");
    onSave({ ...p, name: name.trim().slice(0, 60), amount_cents: c, category: cat.trim().slice(0, 40), date: date || null });
  }
  return (
    <div className="subform">
      <label>What for<input value={name} maxLength={60} placeholder="e.g. Leo – gearbox labour" onChange={(e) => setName(e.target.value)} autoFocus /></label>
      <div className="frow">
        <label>Amount $<input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
        <label>When (optional)<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <label>Category<input list="set-cats" value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} /></label>
      {err && <p className="error">{err}</p>}
      <div className="row gap8"><button type="button" className="btn primary small" onClick={go}>Save</button><button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

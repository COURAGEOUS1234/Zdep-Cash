import { useMemo, useState } from "react";
import { type Entry, type Kind, OUT_CATEGORIES, IN_CATEGORIES, addMany } from "../lib/data";
import {
  type Parsed, type Mapping, type CleanRow, type Rules, type DateFormat, type SignRule,
  parseCsv, guessMapping, cleanRows, toNewEntries, loadRules, saveRules, ruleText,
} from "../lib/csv";
import { aiMapColumns, aiCategorize } from "../lib/ai";
import { money, dayKey } from "../lib/analytics";

const KEYWORDS: Array<[RegExp, string]> = [
  [/\b(kombi|bus|taxi|mushikashika|fare|fuel|petrol|diesel|uber|indrive|zupco)\b/i, "Transport"],
  [/\b(zesa|electricity|water bill|council|rates|wifi|internet|dstv)\b/i, "Utilities"],
  [/\b(airtime|bundle|data|econet|netone|telecel)\b/i, "Airtime & data"],
  [/\b(ok mart|ok zimbabwe|tm|pick ?n ?pay|spar|choppies|groceries|bread|mealie|sugar|cooking oil)\b/i, "Groceries"],
  [/\b(lunch|sadza|chicken|food|takeaway|chicken inn|pizza|restaurant|snack|drinks?)\b/i, "Food"],
  [/\b(rent|lodging)\b/i, "Rent"],
  [/\b(pharmacy|clinic|doctor|hospital|medicine)\b/i, "Health"],
  [/\b(church|tithe|offering|donation)\b/i, "Church & giving"],
];

type Step = "pick" | "columns" | "review" | "done";
type Filter = "all" | "other" | "duplicate" | "error";

export function ImportFlow({ uid, entries, onImported, onClose }: {
  uid: string; entries: Entry[]; onImported: (saved: Entry[]) => void; onClose: () => void;
}) {
  const [step, setStep] = useState<Step>("pick");
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [rules, setRules] = useState<Rules>(() => loadRules(uid));
  const [include, setInclude] = useState<Record<number, boolean>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [note, setNote] = useState("");
  const [savedCount, setSavedCount] = useState(0);

  const known = useMemo(() => [...new Set([...OUT_CATEGORIES, ...IN_CATEGORIES, ...entries.map((e) => e.category)])], [entries]);
  const knownLower = useMemo(() => new Map(known.map((c) => [c.toLowerCase(), c])), [known]);

  const categoryFor = useMemo(() => (raw: string, n: string, kind: Kind) => {
    const key = ruleText(raw, n);
    if (rules[key]) return rules[key];
    if (raw && knownLower.has(raw.toLowerCase())) return knownLower.get(raw.toLowerCase())!;
    for (const [re, c] of KEYWORDS) if (kind === "out" && re.test(`${raw} ${n}`)) return c;
    if (raw) return raw.slice(0, 40);
    return "Other";
  }, [rules, knownLower]);

  const rows: CleanRow[] = useMemo(() => {
    if (!parsed || !mapping) return [];
    return cleanRows(parsed, mapping, entries, categoryFor).map((r) => ({ ...r, include: include[r.i] ?? r.include }));
  }, [parsed, mapping, entries, categoryFor, include]);

  const counts = useMemo(() => ({
    ok: rows.filter((r) => r.status === "ok").length, dup: rows.filter((r) => r.status === "duplicate").length,
    err: rows.filter((r) => r.status === "error").length, other: rows.filter((r) => r.status !== "error" && r.category === "Other").length,
    chosen: rows.filter((r) => r.include && r.status !== "error").length,
  }), [rows]);

  function load(text: string, name: string) {
    setErr("");
    try {
      const p = parseCsv(text);
      if (!p.headers.length || !p.rows.length) { setErr("That file has no rows I can read. It needs a header row, then one row per entry."); return; }
      if (p.rows.length > 5000) { setErr(`That file has ${p.rows.length} rows. Split it into files of 5,000 rows or fewer.`); return; }
      setParsed(p); setMapping(guessMapping(p)); setFileName(name); setInclude({}); setStep("columns");
    } catch (e) { setErr((e as Error).message); }
  }
  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.size > 5_000_000) { setErr("That file is over 5 MB."); return; }
    load(await f.text(), f.name);
  }
  async function aiMap() {
    if (!parsed || !mapping) return;
    setBusy("map"); setErr("");
    try { setMapping(await aiMapColumns(parsed, mapping)); setNote("AI set the columns. Check the preview."); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }
  async function aiSort() {
    setBusy("cat"); setErr(""); setNote("");
    try {
      const learned: Rules = {};
      for (const kind of ["out", "in"] as Kind[]) {
        const texts = [...new Set(rows.filter((r) => r.status !== "error" && r.kind === kind && r.category === "Other")
          .map((r) => ruleText(r.rawCategory, r.note)).filter(Boolean))];
        const map = await aiCategorize(texts, kind === "out" ? known : IN_CATEGORIES, kind);
        Object.assign(learned, map);
      }
      const n = Object.keys(learned).length;
      const next = { ...rules, ...learned }; setRules(next); saveRules(uid, next);
      setNote(n ? `AI sorted ${n} descriptions. Saved on this phone so the next import sorts them the same way.` : "Nothing left to sort.");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }
  function setCategory(r: CleanRow, c: string) {
    const key = ruleText(r.rawCategory, r.note);
    const next = { ...rules, [key]: c }; setRules(next); saveRules(uid, next);
  }
  async function doImport() {
    const list = toNewEntries(rows);
    if (!list.length) return;
    setBusy("save"); setErr("");
    try { const saved = await addMany(list, setSavedCount); setSavedCount(saved.length); onImported(saved); setStep("done"); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  const shown = rows.filter((r) => filter === "all" ? true : filter === "other" ? r.status !== "error" && r.category === "Other" : r.status === filter);
  const cols = parsed?.headers ?? [];
  const sel = (key: keyof Mapping, label: string) => (
    <label>{label}<select value={(mapping?.[key] as string) ?? ""} onChange={(e) => setMapping((m) => m && { ...m, [key]: e.target.value || null })}>
      <option value="">—</option>{cols.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
  );

  return (
    <section className="card form import">
      <header className="row" style={{ justifyContent: "space-between" }}>
        <h3>Import CSV{fileName && <span className="muted small"> · {fileName}</span>}</h3>
        <button className="icon" aria-label="Close import" onClick={onClose}><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
      </header>

      {step === "pick" && <>
        <p className="muted small">Bank, EcoCash or spreadsheet exports work. Needs a header row and, per row, a date and an amount. Up to 5,000 rows.</p>
        <label className="drop">
          <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => onFile(e.target.files?.[0])} />
          <span>Choose a CSV file</span>
        </label>
        <details><summary className="muted small">Or paste CSV text</summary>
          <PasteBox onLoad={(t) => load(t, "pasted")} />
        </details>
      </>}

      {step === "columns" && mapping && parsed && <>
        <p className="muted small">{parsed.rows.length} rows, {cols.length} columns. Tell it which column is which, or let AI read the headers and the first 12 rows.</p>
        <button className="btn" onClick={aiMap} disabled={!!busy}>{busy === "map" ? "Reading…" : "Ask AI to map columns"}</button>
        <div className="controls">
          {sel("date", "Date")}
          <label>Date order<select value={mapping.dateFormat} onChange={(e) => setMapping({ ...mapping, dateFormat: e.target.value as DateFormat })}>
            <option value="DMY">Day/Month/Year</option><option value="MDY">Month/Day/Year</option><option value="YMD">Year-Month-Day</option></select></label>
          <label>Money in/out<select value={mapping.sign} onChange={(e) => setMapping({ ...mapping, sign: e.target.value as SignRule })}>
            <option value="all_spending">Every row is spending</option>
            <option value="negative_is_spending">Negative = spent</option>
            <option value="positive_is_spending">Positive = spent</option>
            <option value="type_column">From a type column</option>
            <option value="debit_credit">Separate out/in columns</option></select></label>
          {mapping.sign === "debit_credit" ? <>{sel("debit", "Money out")}{sel("credit", "Money in")}</> : sel("amount", "Amount")}
          {mapping.sign === "type_column" && sel("type", "Type column")}
          {sel("note", "Description")}
          {sel("category", "Category (optional)")}
        </div>
        <Preview rows={rows.slice(0, 5)} />
        <button className="btn primary" disabled={!counts.ok && !counts.dup} onClick={() => setStep("review")}>Next: clean & review</button>
      </>}

      {step === "review" && <>
        <div className="stats">
          <span><b>{counts.ok}</b> ready</span><span><b>{counts.dup}</b> duplicates</span>
          <span><b>{counts.err}</b> can't read</span><span><b>{counts.other}</b> uncategorised</span>
        </div>
        <button className="btn" onClick={aiSort} disabled={!!busy || !counts.other}>{busy === "cat" ? "Sorting…" : `Ask AI to categorise ${counts.other ? `(${counts.other})` : ""}`}</button>
        <p className="muted small">AI gets only the description texts, not amounts or dates. Changing a category fixes every row with the same text, and it's remembered for next time.</p>
        <div className="chips scroll" role="radiogroup" aria-label="Show">
          {([["all", "All"], ["other", "Uncategorised"], ["duplicate", "Duplicates"], ["error", "Can't read"]] as Array<[Filter, string]>).map(([f, l]) =>
            <button key={f} role="radio" aria-checked={filter === f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{l}</button>)}
        </div>
        <div className="rows">
          {shown.slice(0, 300).map((r) => (
            <div key={r.i} className={`irow ${r.status}`}>
              <input type="checkbox" aria-label={`Include row ${r.i}`} checked={r.include && r.status !== "error"} disabled={r.status === "error"}
                onChange={(e) => setInclude((x) => ({ ...x, [r.i]: e.target.checked }))} />
              <div className="grow">
                <div className="row gap8"><span className="muted small">{r.date ? dayKey(r.date) : `Row ${r.i}`}</span>
                  <span className="grow ellip">{r.note || r.rawCategory || "—"}</span>
                  <b className={`amt ${r.kind}`}>{r.cents ? `${r.kind === "out" ? "−" : "+"}${money(r.cents)}` : ""}</b></div>
                {r.problem ? <p className={r.status === "error" ? "error" : "muted small"}>{r.problem}</p> :
                  <select className="cat" value={r.category} onChange={(e) => setCategory(r, e.target.value === "__new" ? (prompt("New category name")?.trim().slice(0, 40) || r.category) : e.target.value)}>
                    {[...new Set([r.category, ...known])].map((c) => <option key={c} value={c}>{c}</option>)}
                    <option value="__new">+ New category…</option>
                  </select>}
              </div>
            </div>
          ))}
          {shown.length > 300 && <p className="muted small">Showing 300 of {shown.length}. All of them will import.</p>}
        </div>
        <div className="row gap8">
          <button className="btn ghost" onClick={() => setStep("columns")}>Back</button>
          <button className="btn primary grow" onClick={doImport} disabled={!!busy || !counts.chosen}>
            {busy === "save" ? `Saving ${savedCount}…` : `Import ${counts.chosen} ${counts.chosen === 1 ? "entry" : "entries"}`}</button>
        </div>
      </>}

      {step === "done" && <>
        <p className="headline">Imported {savedCount} entries.</p>
        <p className="muted small">Reports and AI charts now include them. Duplicates and unreadable rows were skipped.</p>
        <button className="btn primary" onClick={onClose}>Done</button>
      </>}

      {note && <p className="muted small">{note}</p>}
      {err && <p className="error">{err}</p>}
    </section>
  );
}

function PasteBox({ onLoad }: { onLoad: (t: string) => void }) {
  const [t, setT] = useState("");
  return <div className="form" style={{ marginTop: 8 }}>
    <textarea rows={5} value={t} onChange={(e) => setT(e.target.value)} placeholder={"Date,Description,Amount\n04/12/2026,kombi to town,1.00"} />
    <button className="btn" disabled={!t.trim()} onClick={() => onLoad(t)}>Read pasted text</button>
  </div>;
}

function Preview({ rows }: { rows: CleanRow[] }) {
  if (!rows.length) return null;
  return <div className="tablewrap"><table>
    <thead><tr><th>Date</th><th>Description</th><th className="num">Amount</th></tr></thead>
    <tbody>{rows.map((r) => <tr key={r.i}>
      <td>{r.date ? dayKey(r.date) : <span className="error">?</span>}</td>
      <td>{r.note || r.rawCategory || "—"}</td>
      <td className={`num amt ${r.kind}`}>{r.cents ? `${r.kind === "out" ? "−" : "+"}${money(r.cents)}` : <span className="error">?</span>}</td>
    </tr>)}</tbody></table></div>;
}

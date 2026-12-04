import { useMemo, useState } from "react";
import { ChartView } from "./ChartView";
import {
  type ChartSpec, type ChartType, type GroupBy, type PeriodPreset, CHART_TYPES, GROUP_BYS, PRESETS, PRESET_LABEL,
  runSpec, fmtMetric,
} from "../lib/analytics";
import type { Entry } from "../lib/data";

const TYPE_LABEL: Record<ChartType, string> = {
  bar: "Bars", hbar: "Ranked bars", line: "Line", area: "Area", pie: "Donut", stacked_bar: "Stacked", table: "Table",
};

interface Props {
  spec: ChartSpec;
  entries: Entry[];
  onChange?: (s: ChartSpec) => void;
  onAiAdjust?: (instruction: string) => Promise<void>;
  onPin?: () => void;
  onRemove?: () => void;
  pinned?: boolean;
  source?: "ai" | "built-in";
}

export function ChartCard({ spec, entries, onChange, onAiAdjust, onPin, onRemove, pinned, source }: Props) {
  const result = useMemo(() => runSpec(spec, entries), [spec, entries]);
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const preset = "preset" in spec.period ? spec.period.preset : "";
  const total = spec.metric === "count" || spec.kind === "both" ? `${result.matched} entries` : fmtMetric("sum", result.totalCents / 100);

  async function adjust() {
    if (!ask.trim() || !onAiAdjust) return;
    setBusy(true); setErr("");
    try { await onAiAdjust(ask.trim()); setAsk(""); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="card chart">
      <header>
        <div>
          <h3>{spec.title}</h3>
          <p className="sub">{result.periodLabel} · {total}{source === "ai" && <span className="tag">AI layout</span>}</p>
        </div>
        <div className="row gap4">
          {onChange && <button className="icon" aria-label="Adjust chart" aria-expanded={open} onClick={() => setOpen(!open)}>
            <svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
          </button>}
          {onPin && <button className={`icon ${pinned ? "on" : ""}`} aria-label={pinned ? "Unpin from reports" : "Pin to reports"} onClick={onPin}>
            <svg viewBox="0 0 24 24"><path d="M9 4h6l-1 5 3 3H7l3-3-1-5zM12 12v8" /></svg>
          </button>}
          {onRemove && <button className="icon" aria-label="Remove chart" onClick={onRemove}>
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>}
        </div>
      </header>

      {open && onChange && (
        <div className="controls">
          <label>Type<select value={spec.chart} onChange={(e) => onChange({ ...spec, chart: e.target.value as ChartType })}>
            {CHART_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select></label>
          <label>Group<select value={spec.groupBy} onChange={(e) => onChange({ ...spec, groupBy: e.target.value as GroupBy })}>
            {GROUP_BYS.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
          <label>Period<select value={preset} onChange={(e) => onChange({ ...spec, period: { preset: e.target.value as PeriodPreset } })}>
            {!preset && <option value="">Custom</option>}
            {PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABEL[p]}</option>)}</select></label>
          <label>Measure<select value={spec.metric} onChange={(e) => onChange({ ...spec, metric: e.target.value as ChartSpec["metric"] })}>
            <option value="sum">Total $</option><option value="count">Count</option><option value="avg">Avg $</option></select></label>
          <label>Split<select value={spec.seriesBy ?? ""} onChange={(e) => onChange({ ...spec, seriesBy: (e.target.value || null) as ChartSpec["seriesBy"] })}>
            <option value="">None</option><option value="category">By category</option><option value="kind">In vs out</option></select></label>
          {onAiAdjust && (
            <form className="adjust" onSubmit={(e) => { e.preventDefault(); adjust(); }}>
              <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Or tell AI: “only food and transport, weekly”" />
              <button className="btn small" disabled={busy || !ask.trim()}>{busy ? "…" : "Adjust"}</button>
            </form>
          )}
          {err && <p className="error">{err}</p>}
        </div>
      )}

      <ChartView spec={spec} result={result} />
      {spec.explanation && <p className="explain">{spec.explanation}</p>}
    </section>
  );
}

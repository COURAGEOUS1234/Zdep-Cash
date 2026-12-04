import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, AreaChart, Area, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";
import { type ChartSpec, type ChartResult, shortLabel, fmtMetric } from "../lib/analytics";

export const PALETTE = ["#8fd6a6", "#f0a35e", "#7fb4f0", "#e58fb5", "#d2bd72", "#6fd0d0", "#b39af0", "#8e9a94"];
const AXIS = { stroke: "#5d6b64", fontSize: 12, tickLine: false, axisLine: false } as const;
const TT = {
  contentStyle: { background: "#141b18", border: "1px solid rgba(255,255,255,.12)", borderRadius: 10, fontSize: 13 },
  itemStyle: { color: "#ecefe9" }, labelStyle: { color: "#95a39b" }, cursor: { fill: "rgba(255,255,255,.04)" },
};

const FIXED: Record<string, string> = { "Cash in": "#8fd6a6", "Cash out": "#f0a35e" };

export function ChartView({ spec, result, height = 240 }: { spec: ChartSpec; result: ChartResult; height?: number }) {
  const { rows, series } = result;
  const keys = series.length ? series : ["value"];
  // Spending reads amber, cash in reads green, everywhere.
  const color = (k: string, i: number) => FIXED[k] ?? (k === "value" ? (spec.kind === "in" ? FIXED["Cash in"] : spec.kind === "out" ? FIXED["Cash out"] : PALETTE[0]) : PALETTE[i % PALETTE.length]);
  const fmt = (v: unknown) => fmtMetric(spec.metric, Number(v));
  const tick = (v: unknown) => shortLabel(String(v), spec.groupBy);
  const compact = (v: number) => spec.metric === "count" ? String(v) : `$${v >= 1000 ? (v / 1000).toFixed(1) + "k" : Math.round(v)}`;
  const name = (k: string) => (k === "value" ? (spec.metric === "count" ? "Entries" : spec.metric === "avg" ? "Avg" : "Amount") : k);

  if (!result.matched) return <div className="empty" style={{ height }}>No records match this chart yet.</div>;

  if (spec.chart === "table") {
    return (
      <div className="tablewrap" style={{ maxHeight: height + 60 }}>
        <table>
          <thead><tr><th>{spec.groupBy}</th>{keys.map((k) => <th key={k} className="num">{name(k)}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={String(r.label)}><td>{String(r.label)}</td>{keys.map((k) => <td key={k} className="num">{fmt(r[k])}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    );
  }

  if (spec.chart === "pie") {
    const data = rows.filter((r) => Number(r.__total) > 0).map((r) => ({ name: String(r.label), value: Number(r.__total) }));
    const total = data.reduce((t, d) => t + d.value, 0);
    return (
      <div className="pie">
        <ResponsiveContainer width="100%" height={height}>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="88%" paddingAngle={1.5} stroke="none" isAnimationActive={false}>
              {data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
            </Pie>
            <Tooltip {...TT} formatter={(v) => fmt(v)} />
          </PieChart>
        </ResponsiveContainer>
        <ul className="legend">
          {data.map((d, i) => (
            <li key={d.name}><i style={{ background: PALETTE[i % PALETTE.length] }} />
              <span>{d.name}</span><b>{fmt(d.value)}</b><em>{total ? Math.round((d.value / total) * 100) : 0}%</em></li>
          ))}
        </ul>
      </div>
    );
  }

  const common = { data: rows, margin: { top: 8, right: 8, left: 0, bottom: 0 } };
  const grid = <CartesianGrid stroke="rgba(255,255,255,.06)" vertical={false} />;
  const legend = series.length ? <Legend wrapperStyle={{ fontSize: 12, color: "#95a39b" }} iconType="circle" iconSize={8} /> : null;

  if (spec.chart === "hbar") {
    return (
      <ResponsiveContainer width="100%" height={Math.max(height, rows.length * 30 + 20)}>
        <BarChart {...common} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="rgba(255,255,255,.06)" horizontal={false} />
          <XAxis type="number" {...AXIS} tickFormatter={compact} />
          <YAxis type="category" dataKey="label" {...AXIS} width={110} tickFormatter={tick} />
          <Tooltip {...TT} formatter={(v, n) => [fmt(v), name(String(n))]} />
          {legend}
          {keys.map((k, i) => <Bar key={k} dataKey={k} name={name(k)} stackId="s" fill={color(k, i)} radius={i === keys.length - 1 ? [0, 4, 4, 0] : 0} isAnimationActive={false} />)}
        </BarChart>
      </ResponsiveContainer>
    );
  }

  const x = <XAxis dataKey="label" {...AXIS} tickFormatter={tick} minTickGap={14} interval={spec.groupBy === "weekday" ? 0 : "preserveStartEnd"} />;
  const y = <YAxis {...AXIS} width={48} tickFormatter={compact} />;
  const tt = <Tooltip {...TT} labelFormatter={(l) => String(l)} formatter={(v, n) => [fmt(v), name(String(n))]} />;

  if (spec.chart === "line") {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <LineChart {...common}>{grid}{x}{y}{tt}{legend}
          {keys.map((k, i) => <Line key={k} dataKey={k} name={name(k)} type="monotone" stroke={color(k, i)} strokeWidth={2} dot={false} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    );
  }
  if (spec.chart === "area") {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart {...common}>
          <defs>{keys.map((k, i) => (
            <linearGradient key={k} id={`g${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color(k, i)} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color(k, i)} stopOpacity={0} />
            </linearGradient>))}
          </defs>
          {grid}{x}{y}{tt}{legend}
          {keys.map((k, i) => <Area key={k} dataKey={k} name={name(k)} type="monotone" stackId={series.length ? "s" : undefined} stroke={color(k, i)} strokeWidth={2} fill={`url(#g${i})`} isAnimationActive={false} />)}
        </AreaChart>
      </ResponsiveContainer>
    );
  }
  // bar / stacked_bar
  const stacked = spec.chart === "stacked_bar";
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart {...common}>{grid}{x}{y}{tt}{legend}
        {keys.map((k, i) => (
          <Bar key={k} dataKey={k} name={name(k)} stackId={stacked ? "s" : undefined} fill={color(k, i)}
            radius={!stacked || i === keys.length - 1 ? [4, 4, 0, 0] : 0} maxBarSize={36} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

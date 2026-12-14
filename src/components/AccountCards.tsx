import { useEffect, useState } from "react";
import type { Entry } from "../lib/data";
import { DEMO } from "../lib/supabase";
import { entriesToCsv } from "../lib/localdata";
import { type AdminStats, type Invite, adminStats, deleteMyAccount, isAdmin, listInvites, newInvite, revokeInvite } from "../lib/account";

function Card({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return <section className="card form set"><h3>{title}</h3>{sub && <p className="muted small">{sub}</p>}{children}</section>;
}

/** Everyone: who I'm signed in as, take my data with me, delete my account. */
export function AccountCard({ email, entries }: { email: string; entries: Entry[] }) {
  const [confirming, setConfirming] = useState(false);
  const [word, setWord] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");

  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([entriesToCsv(entries)], { type: "text/csv" }));
    a.download = `zdep-cash-all-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  }
  async function remove() {
    setBusy(true); setErr("");
    try { await deleteMyAccount(); } catch (x) { setErr(x instanceof Error ? x.message : "Could not delete. Try again."); setBusy(false); }
  }
  return (
    <Card title="My account" sub={`Signed in as ${email}`}>
      <button type="button" className="btn ghost wide" onClick={download} disabled={!entries.length}>Download all my entries (CSV)</button>
      {!confirming ? (
        <button type="button" className="link small del" onClick={() => setConfirming(true)} disabled={DEMO}>Delete my account and data</button>
      ) : (
        <>
          <p className="small error">This permanently deletes every entry and setting you have in ZDEP Cash, and your report page. It can't be undone. Download your CSV first.</p>
          <label>Type DELETE to confirm<input value={word} autoCapitalize="characters" autoComplete="off" onChange={(e) => setWord(e.target.value)} /></label>
          {err && <p className="error" role="alert">{err}</p>}
          <div className="setrow">
            <button type="button" className="btn small" disabled={word !== "DELETE" || busy} onClick={remove}>{busy ? "Deleting…" : "Delete everything"}</button>
            <button type="button" className="btn small ghost" onClick={() => { setConfirming(false); setWord(""); }}>Cancel</button>
          </div>
        </>
      )}
    </Card>
  );
}

/** Owner only (the server re-checks every call): invite codes and head-counts. Never shows anyone's entries. */
export function AdminCard() {
  const [admin, setAdmin] = useState(false);
  const [invites, setInvites] = useState<Invite[]>([]); const [stats, setStats] = useState<AdminStats | null>(null);
  const [label, setLabel] = useState(""); const [uses, setUses] = useState("1"); const [days, setDays] = useState("14");
  const [fresh, setFresh] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  async function refresh() {
    try { const [i, s] = await Promise.all([listInvites(), adminStats()]); setInvites(i); setStats(s); } catch (x) { setErr(x instanceof Error ? x.message : "Could not load."); }
  }
  useEffect(() => { if (DEMO) return; isAdmin().then((a) => { setAdmin(a); if (a) void refresh(); }); }, []);
  if (!admin) return null;

  async function create() {
    setBusy(true); setErr("");
    try { setFresh(await newInvite(label.trim(), Math.max(1, Number(uses) || 1), Number(days) || 0)); setLabel(""); await refresh(); }
    catch (x) { setErr(x instanceof Error ? x.message : "Could not create the code."); }
    setBusy(false);
  }
  const live = (i: Invite) => !i.revoked && i.uses < i.max_uses && (!i.expires_at || new Date(i.expires_at) > new Date());
  return (
    <Card title="Invite codes" sub="People need a code to create an account. A code is shown once, when you make it.">
      {stats && <p className="small muted">{stats.accounts} accounts ({stats.cash_only_accounts} made in ZDEP Cash) · {stats.entries} entries · {stats.ai_calls_24h} AI calls in 24h. Counts only: you can't see anyone's entries.</p>}
      <div className="setrow">
        <label className="grow">Who is it for<input value={label} maxLength={60} placeholder="e.g. Tendai" onChange={(e) => setLabel(e.target.value)} /></label>
        <label>Uses<input inputMode="numeric" value={uses} onChange={(e) => setUses(e.target.value.replace(/\D/g, ""))} /></label>
        <label>Valid days<input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} /></label>
        <button type="button" className="btn small" disabled={busy} onClick={create}>Make code</button>
      </div>
      {fresh && <p className="banner" role="status">New code: <strong>{fresh}</strong>. Copy it now, it won't be shown again.</p>}
      {err && <p className="error" role="alert">{err}</p>}
      {invites.map((i) => (
        <div key={i.id} className="setrow small">
          <div className="grow">{i.label || "No label"} · {i.uses}/{i.max_uses} used{i.expires_at ? ` · expires ${new Date(i.expires_at).toLocaleDateString("en-GB")}` : ""}{!live(i) ? " · closed" : ""}</div>
          {live(i) && <button type="button" className="link small del" onClick={async () => { await revokeInvite(i.id); await refresh(); }}>Revoke</button>}
        </div>
      ))}
    </Card>
  );
}

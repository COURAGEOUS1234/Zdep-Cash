// ZDEP Cash sign-up. The only way to create a Cash-only account: an invite code is required and checked here.
// Deploy with verify_jwt = false (the caller has no session yet). Uses the project's service role, which stays server-side.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGIN_RE = /^(https:\/\/zdep-cash[a-z0-9-]*\.vercel\.app|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGIN_RE.test(o) ? o : "https://zdep-cash.vercel.app",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}
const reply = (req: Request, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Method not allowed" });

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, 400, { error: "Bad request" }); }
  const email = String(b.email ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  const code = String(b.code ?? "");
  if (!EMAIL_RE.test(email)) return reply(req, 400, { error: "Enter a valid email address." });
  if (password.length < 8 || password.length > 72) return reply(req, 400, { error: "Use a password of 8 to 72 characters." });
  if (!code.trim()) return reply(req, 400, { error: "Enter your invite code." });

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 80);

  const { data: inviteId, error: invErr } = await admin.rpc("cash_redeem_invite", { p_code: code, p_ip: ip });
  if (invErr) {
    if (/too_many_attempts/.test(invErr.message)) return reply(req, 429, { error: "Too many wrong codes. Try again in 15 minutes." });
    if (/invalid_code/.test(invErr.message)) return reply(req, 400, { error: "That invite code isn't valid, has expired or is used up." });
    console.error("[cash-signup] redeem", invErr.message);
    return reply(req, 500, { error: "Could not check the invite code. Try again." });
  }

  const { data: created, error: userErr } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { app: "zdep-cash" },
  });
  if (userErr || !created?.user) {
    await admin.rpc("cash_release_invite", { p_id: inviteId });   // give the invite use back
    if (/already|registered|exists/i.test(userErr?.message ?? "")) return reply(req, 409, { error: "That email already has an account. Sign in instead." });
    console.error("[cash-signup] createUser", userErr?.message);
    return reply(req, 500, { error: "Could not create the account. Try again." });
  }

  const { error: profErr } = await admin.from("cash_profiles").insert({ user_id: created.user.id, cash_only: true, invite_id: inviteId });
  if (profErr) {
    // No profile means no 20/day AI cap and no cash-only handling: undo the account rather than leave a half-made one.
    await admin.auth.admin.deleteUser(created.user.id);
    await admin.rpc("cash_release_invite", { p_id: inviteId });
    console.error("[cash-signup] profile", profErr.message);
    return reply(req, 500, { error: "Could not finish creating the account. Try again." });
  }
  return reply(req, 200, { ok: true });
});

# ZDEP Cash

**Android test build:** https://github.com/COURAGEOUS1234/Zdep-Cash/releases/download/latest/zdep-cash.apk (rebuilt on every push to `main`).

Track the cash you spend from your pocket. Log spends and cash-in, see where it goes, and ask AI for the chart you want.

- **Sign-in:** your ZDEP account (same Supabase project, `jvyyafqclmndtmtosnfk`).
- **Data:** `public.personal_cash_entries` (owner-only RLS, USD cents). Migration in `supabase/migrations/`.
- **AI:** calls ZDEP's `zdep-ai-proxy` edge function with the user's session. The provider key, model choice and daily cap live there. The AI only chooses chart layouts and writes the report from totals computed in the browser; it never supplies numbers.
- **Offline:** entries made without signal are queued on the phone and synced (idempotent on `client_id`).

```
npm ci && npm run dev      # local
npm run build              # typecheck + build
VITE_DEMO=1 npm run dev    # sample data, no sign-in (badged "Demo data")
```
Deploy: Vercel, framework Vite, no env vars needed (public Supabase URL and publishable key are defaults in `src/lib/supabase.ts`).

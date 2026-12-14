# ZDEP Cash

**Android test build:** https://github.com/COURAGEOUS1234/Zdep-Cash/releases/download/latest/zdep-cash.apk (rebuilt on every push to `main`).

Track the cash you spend from your pocket. Log spends and cash-in, see where it goes, and ask AI for the chart you want.

- **Accounts:** each person has their own account (same Supabase project, `jvyyafqclmndtmtosnfk`, but no ZDEP marketplace profile). Sign-up needs an invite code, checked by the `cash-signup` edge function. Existing ZDEP accounts can still sign in. Owner makes codes in Settings > Invite codes. Cash-only accounts get 20 AI calls a day (`ai_quota()`). Settings > My account: download all entries, delete account and data.
- **Local data:** the offline queue, settings and pins are cached per user on the device and wiped on sign out (`src/lib/localdata.ts`).
- **Data:** `public.personal_cash_entries` (owner-only RLS, USD cents). Migration in `supabase/migrations/`.
- **AI:** calls ZDEP's `zdep-ai-proxy` edge function with the user's session. The provider key, model choice and daily cap live there. The AI only chooses chart layouts and writes the report from totals computed in the browser; it never supplies numbers.
- **Offline:** entries made without signal are queued on the phone and synced (idempotent on `client_id`).

```
npm ci && npm run dev      # local
npm run build              # typecheck + build
VITE_DEMO=1 npm run dev    # sample data, no sign-in (badged "Demo data")
```
Deploy: Vercel, framework Vite, no env vars needed (public Supabase URL and publishable key are defaults in `src/lib/supabase.ts`).

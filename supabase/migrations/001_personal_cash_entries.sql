-- ZDEP Cash: personal cash-in-hand ledger.
-- One row per cash movement. Amounts are integer US cents. Each user sees only their own rows.

create table if not exists public.personal_cash_entries (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id    uuid not null,                    -- idempotency key from the device (offline queue)
  kind         text not null check (kind in ('in', 'out')),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000),
  category     text not null check (char_length(category) between 1 and 40),
  note         text check (note is null or char_length(note) <= 200),
  occurred_at  timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  unique (user_id, client_id)
);

comment on table public.personal_cash_entries is
  'ZDEP Cash app: a person''s own cash in/out log (USD cents). Owner-only via RLS. Not trade data.';

create index if not exists personal_cash_entries_user_time_idx
  on public.personal_cash_entries (user_id, occurred_at desc);

alter table public.personal_cash_entries enable row level security;

create policy "own cash entries: select" on public.personal_cash_entries
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own cash entries: insert" on public.personal_cash_entries
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own cash entries: update" on public.personal_cash_entries
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own cash entries: delete" on public.personal_cash_entries
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.personal_cash_entries from anon;
grant select, insert, update, delete on public.personal_cash_entries to authenticated;

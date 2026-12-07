-- ZDEP Cash settings: recurring bills, budgets, low-cash floor, daily limit,
-- quick-add buttons, category rules and reminders. One JSON row per user.
create table if not exists public.personal_cash_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.personal_cash_settings enable row level security;
create policy "own settings select" on public.personal_cash_settings for select to authenticated using (user_id = auth.uid());
create policy "own settings insert" on public.personal_cash_settings for insert to authenticated with check (user_id = auth.uid());
create policy "own settings update" on public.personal_cash_settings for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.personal_cash_settings from anon;
grant select, insert, update on public.personal_cash_settings to authenticated;

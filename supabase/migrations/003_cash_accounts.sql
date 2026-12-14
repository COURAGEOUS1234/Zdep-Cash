-- ZDEP Cash accounts (multi-user).
--  1. cash_profiles: marks an auth user as a ZDEP Cash account. cash_only = created in ZDEP Cash, no ZDEP marketplace profile.
--  2. Invite-code sign-up (codes are stored hashed; redeemed by the cash-signup edge function).
--  3. ZDEP's handle_new_user trigger skips Cash sign-ups; ai_quota gives Cash-only accounts 20 AI calls/day.
--  4. Account tools: delete my account (+ data), admin invites and counts-only stats.
--  5. Per-owner report-site layer (report_v2_*): every row and function is keyed to an owner. The old single-owner
--     report_* functions and tables are left untouched until the site is switched over.
-- Additive and idempotent. No existing table loses data.

-- ---------------------------------------------------------------- 1. profiles
create table if not exists public.cash_profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 60),
  cash_only    boolean not null default true,
  invite_id    uuid,
  created_at   timestamptz not null default now()
);
alter table public.cash_profiles enable row level security;
drop policy if exists "own cash profile: select" on public.cash_profiles;
create policy "own cash profile: select" on public.cash_profiles for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own cash profile: update" on public.cash_profiles;
create policy "own cash profile: update" on public.cash_profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.cash_profiles from anon, authenticated;
grant select on public.cash_profiles to authenticated;
grant update (display_name) on public.cash_profiles to authenticated;

-- Everyone who already uses ZDEP Cash came from a ZDEP account, so they are not cash-only.
insert into public.cash_profiles (user_id, cash_only)
select distinct u, false from (
  select user_id as u from public.personal_cash_entries
  union select user_id from public.personal_cash_settings
) x where u is not null
on conflict (user_id) do nothing;

create table if not exists public.cash_admins (user_id uuid primary key references auth.users (id) on delete cascade);
alter table public.cash_admins enable row level security;
revoke all on public.cash_admins from anon, authenticated;
-- The app's first user (whoever logged the oldest entry) is the owner/admin. Add more admins by inserting into cash_admins.
insert into public.cash_admins (user_id)
select user_id from public.personal_cash_entries order by created_at limit 1
on conflict do nothing;

-- ---------------------------------------------------------------- 2. invites
create table if not exists public.cash_invites (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null unique,
  label      text check (label is null or char_length(label) <= 60),
  max_uses   int  not null default 1 check (max_uses between 1 and 1000),
  uses       int  not null default 0 check (uses >= 0),
  expires_at timestamptz,
  revoked    boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.cash_invites enable row level security;
revoke all on public.cash_invites from anon, authenticated;

create table if not exists public.cash_signup_attempts (
  id bigint generated always as identity primary key,
  ip text, ok boolean not null, at timestamptz not null default now()
);
create index if not exists cash_signup_attempts_ip_at on public.cash_signup_attempts (ip, at desc);
alter table public.cash_signup_attempts enable row level security;
revoke all on public.cash_signup_attempts from anon, authenticated;

create or replace function public.cash_code_hash(p_code text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
$$;

-- Called only by the cash-signup edge function (service role). Atomic: one use is taken or an error is raised.
create or replace function public.cash_redeem_invite(p_code text, p_ip text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare inv public.cash_invites; fails int; v_ip text := left(coalesce(p_ip, ''), 80);
begin
  select count(*) into fails from public.cash_signup_attempts a where a.ip = v_ip and not a.ok and a.at > now() - interval '15 minutes';
  if fails >= 8 then raise exception 'too_many_attempts'; end if;
  select * into inv from public.cash_invites i
   where i.code_hash = public.cash_code_hash(p_code) and not i.revoked and i.uses < i.max_uses and (i.expires_at is null or i.expires_at > now())
   for update;
  if inv.id is null then
    insert into public.cash_signup_attempts (ip, ok) values (v_ip, false);
    raise exception 'invalid_code';
  end if;
  update public.cash_invites set uses = uses + 1 where id = inv.id;
  insert into public.cash_signup_attempts (ip, ok) values (v_ip, true);
  return inv.id;
end $$;

create or replace function public.cash_release_invite(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.cash_invites set uses = greatest(uses - 1, 0) where id = p_id
$$;

revoke all on function public.cash_code_hash(text) from public, anon, authenticated;
revoke all on function public.cash_redeem_invite(text, text) from public, anon, authenticated;
revoke all on function public.cash_release_invite(uuid) from public, anon, authenticated;
grant execute on function public.cash_redeem_invite(text, text) to service_role;
grant execute on function public.cash_release_invite(uuid) to service_role;

-- ---------------------------------------------------------------- 3. ZDEP hooks
-- ZDEP's sign-up trigger: same behaviour as before, except Cash sign-ups get no marketplace profile or role.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.raw_user_meta_data ->> 'app', '') = 'zdep-cash' then
    return new;
  end if;
  insert into public.profiles (id, full_name, avatar_url)
  values (new.id, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'avatar_url');
  insert into public.user_roles (user_id, role) values (new.id, 'buyer');
  return new;
end $$;

-- Daily AI cap: 20 for Cash-only accounts, 300 for everyone else (unchanged); platform admins exempt (unchanged).
create or replace function public.ai_quota() returns jsonb
language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  with l as (select case when exists (select 1 from public.cash_profiles where user_id = auth.uid() and cash_only) then 20 else 300 end as lim),
       u as (select count(*) as c from public.ai_usage where user_id = auth.uid() and created_at > now() - interval '24 hours')
  select jsonb_build_object('limit', l.lim, 'used', u.c, 'ok', public.is_platform_admin() or u.c < l.lim) from l, u
$$;

-- ---------------------------------------------------------------- 4. account tools
create or replace function public.cash_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cash_admins where user_id = auth.uid())
$$;

create or replace function public.cash_admin_new_invite(p_label text default null, p_max_uses int default 1, p_days int default 14) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare raw text; code text;
begin
  if not public.cash_is_admin() then raise exception 'not allowed'; end if;
  raw := upper(encode(extensions.gen_random_bytes(6), 'hex'));
  code := substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4);
  insert into public.cash_invites (code_hash, label, max_uses, expires_at)
  values (public.cash_code_hash(code), left(p_label, 60), greatest(1, least(coalesce(p_max_uses, 1), 1000)),
          case when p_days is null or p_days <= 0 then null else now() + make_interval(days => p_days) end);
  return code;   -- shown once; only the hash is stored
end $$;

create or replace function public.cash_admin_invites() returns table (id uuid, label text, uses int, max_uses int, expires_at timestamptz, revoked boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.cash_is_admin() then raise exception 'not allowed'; end if;
  return query select i.id, i.label, i.uses, i.max_uses, i.expires_at, i.revoked, i.created_at from public.cash_invites i order by i.created_at desc limit 50;
end $$;

create or replace function public.cash_admin_revoke_invite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.cash_is_admin() then raise exception 'not allowed'; end if;
  update public.cash_invites set revoked = true where id = p_id;
end $$;

-- Counts only. The admin never sees another user's entries, notes or settings through this.
create or replace function public.cash_admin_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.cash_is_admin() then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'accounts', (select count(*) from public.cash_profiles),
    'cash_only_accounts', (select count(*) from public.cash_profiles where cash_only),
    'entries', (select count(*) from public.personal_cash_entries),
    'ai_calls_24h', (select count(*) from public.ai_usage a join public.cash_profiles p on p.user_id = a.user_id where a.created_at > now() - interval '24 hours'));
end $$;

-- Deletes the caller's cash data. A Cash-only account is deleted entirely; a ZDEP account keeps its ZDEP profile.
create or replace function public.cash_delete_my_account() returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); only_cash boolean;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select cash_only into only_cash from public.cash_profiles where user_id = uid;
  delete from public.personal_cash_entries where user_id = uid;
  delete from public.personal_cash_settings where user_id = uid;
  delete from public.report_owners where user_id = uid;   -- cascades the owner's report_v2_* rows
  delete from public.cash_admins where user_id = uid;
  delete from public.cash_profiles where user_id = uid;
  if coalesce(only_cash, false) then
    delete from auth.users where id = uid;
    return 'account_deleted';
  end if;
  return 'data_deleted';
end $$;

-- ---------------------------------------------------------------- 5. per-owner report site layer
create table if not exists public.report_owners (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  slug                 text not null unique check (slug ~ '^[a-z0-9-]{3,30}$'),
  viewer_password_hash text,                       -- null = no viewer access
  created_at           timestamptz not null default now()
);
create table if not exists public.report_v2_access_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.report_owners (user_id) on delete cascade,
  at timestamptz not null default now(), event text not null, viewer_name text, ip text, user_agent text
);
create index if not exists report_v2_access_log_owner_at on public.report_v2_access_log (owner_id, at desc);
create index if not exists report_v2_access_log_ip_at on public.report_v2_access_log (ip, at desc) where event = 'login_failed';
create table if not exists public.report_v2_budgets (
  owner_id uuid not null references public.report_owners (user_id) on delete cascade,
  category text not null, monthly numeric not null, updated_at timestamptz not null default now(),
  primary key (owner_id, category)
);
create table if not exists public.report_v2_settings (
  owner_id uuid not null references public.report_owners (user_id) on delete cascade,
  key text not null, value jsonb not null, updated_at timestamptz not null default now(),
  primary key (owner_id, key)
);
create table if not exists public.report_v2_survey (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.report_owners (user_id) on delete cascade,
  at timestamptz not null default now(), viewer_name text, answers jsonb not null
);
create table if not exists public.report_v2_chat_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.report_owners (user_id) on delete cascade,
  at timestamptz not null default now(), viewer_name text, question text
);
create index if not exists report_v2_survey_owner on public.report_v2_survey (owner_id, at desc);
create index if not exists report_v2_chat_owner on public.report_v2_chat_log (owner_id, at desc);

do $$ declare t text; begin
  foreach t in array array['report_owners','report_v2_access_log','report_v2_budgets','report_v2_settings','report_v2_survey','report_v2_chat_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- All report_v2_* functions: gated by the same server secret as the old ones, and every read or write is filtered by p_owner.
create or replace function public.report_v2_owner_ensure(p_secret text, p_user uuid, p_slug text default null) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'no such user'; end if;
  select slug into s from public.report_owners where user_id = p_user;
  if s is not null then return s; end if;
  s := lower(coalesce(nullif(regexp_replace(coalesce(p_slug, ''), '[^a-zA-Z0-9-]', '', 'g'), ''), 'u' || substr(md5(p_user::text), 1, 8)));
  if s !~ '^[a-z0-9-]{3,30}$' or exists (select 1 from public.report_owners where slug = s) then
    s := 'u' || substr(md5(p_user::text || clock_timestamp()::text), 1, 10);
  end if;
  insert into public.report_owners (user_id, slug) values (p_user, s);
  return s;
end $$;

create or replace function public.report_v2_set_viewer_password(p_secret text, p_owner uuid, p_password text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  if p_password is not null and char_length(p_password) < 8 then raise exception 'password too short'; end if;
  update public.report_owners set viewer_password_hash = case when p_password is null then null else extensions.crypt(p_password, extensions.gen_salt('bf')) end
   where user_id = p_owner;
  return found;
end $$;

create or replace function public.report_v2_viewer_login(p_secret text, p_slug text, p_name text, p_password text, p_ip text, p_ua text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.report_owners; fails int; ok boolean := false;
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  select * into o from public.report_owners where slug = lower(coalesce(p_slug, ''));
  if o.user_id is null then return jsonb_build_object('role', ''); end if;
  select count(*) into fails from public.report_v2_access_log where event = 'login_failed' and ip = left(p_ip, 100) and at > now() - interval '15 minutes';
  if fails < 10 and o.viewer_password_hash is not null and extensions.crypt(coalesce(p_password, ''), o.viewer_password_hash) = o.viewer_password_hash then ok := true; end if;
  insert into public.report_v2_access_log (owner_id, event, viewer_name, ip, user_agent)
  values (o.user_id, case when ok then 'login' else 'login_failed' end, left(p_name, 120), left(p_ip, 100), left(p_ua, 300));
  return jsonb_build_object('role', case when ok then 'viewer' else '' end, 'owner_id', case when ok then o.user_id end);
end $$;

create or replace function public.report_v2_event(p_secret text, p_owner uuid, p_event text, p_name text, p_ip text, p_ua text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  if p_event not in ('view', 'owner_login', 'owner_view') then raise exception 'bad event'; end if;
  insert into public.report_v2_access_log (owner_id, event, viewer_name, ip, user_agent)
  values (p_owner, p_event, left(p_name, 120), left(p_ip, 100), left(p_ua, 300));
  return true;
end $$;

create or replace function public.report_v2_entries(p_secret text, p_owner uuid)
returns table (occurred_at timestamptz, kind text, amount_cents bigint, category text, note text, created_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  return query select e.occurred_at, e.kind, e.amount_cents, e.category, e.note, e.created_at
    from public.personal_cash_entries e where e.user_id = p_owner order by e.occurred_at, e.created_at;
end $$;

create or replace function public.report_v2_app_settings(p_secret text, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  return coalesce((select settings from public.personal_cash_settings where user_id = p_owner), '{}'::jsonb);
end $$;

create or replace function public.report_v2_budgets_get(p_secret text, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_object_agg(category, monthly) from public.report_v2_budgets where owner_id = p_owner), '{}'::jsonb);
end $$;

create or replace function public.report_v2_budget_set(p_secret text, p_owner uuid, p_category text, p_monthly numeric) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  if p_monthly is null then delete from public.report_v2_budgets where owner_id = p_owner and category = p_category;
  else insert into public.report_v2_budgets (owner_id, category, monthly) values (p_owner, left(p_category, 60), p_monthly)
       on conflict (owner_id, category) do update set monthly = excluded.monthly, updated_at = now();
  end if;
  return true;
end $$;

create or replace function public.report_v2_setting_get(p_secret text, p_owner uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  return (select value from public.report_v2_settings where owner_id = p_owner and key = p_key);
end $$;

create or replace function public.report_v2_setting_set(p_secret text, p_owner uuid, p_key text, p_value jsonb) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  insert into public.report_v2_settings (owner_id, key, value) values (p_owner, left(p_key, 40), p_value)
  on conflict (owner_id, key) do update set value = excluded.value, updated_at = now();
  return true;
end $$;

create or replace function public.report_v2_survey_submit(p_secret text, p_owner uuid, p_name text, p_answers jsonb) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  if (select count(*) from public.report_v2_survey where owner_id = p_owner and viewer_name = left(p_name, 120) and at > now() - interval '1 hour') >= 3 then return false; end if;
  insert into public.report_v2_survey (owner_id, viewer_name, answers) values (p_owner, left(p_name, 120), p_answers);
  return true;
end $$;

create or replace function public.report_v2_chat_allow(p_secret text, p_owner uuid, p_name text, p_question text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare cfg jsonb; per_person int; per_site int;
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  select value into cfg from public.report_v2_settings where owner_id = p_owner and key = 'boyo';
  per_person := coalesce((cfg ->> 'perPerson')::int, 25);
  per_site := coalesce((cfg ->> 'perSite')::int, 300);
  if (select count(*) from public.report_v2_chat_log where owner_id = p_owner and viewer_name = left(p_name, 120) and at > now() - interval '24 hours') >= per_person then return 'limit_person'; end if;
  if (select count(*) from public.report_v2_chat_log where owner_id = p_owner and at > now() - interval '24 hours') >= per_site then return 'limit_site'; end if;
  insert into public.report_v2_chat_log (owner_id, viewer_name, question) values (p_owner, left(p_name, 120), left(p_question, 1000));
  return 'ok';
end $$;

create or replace function public.report_v2_owner_data(p_secret text, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.report_secret_ok(p_secret) then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'log', coalesce((select jsonb_agg(to_jsonb(l) order by l.at desc) from (select at, event, viewer_name, ip, user_agent from public.report_v2_access_log where owner_id = p_owner order by at desc limit 500) l), '[]'::jsonb),
    'survey', coalesce((select jsonb_agg(to_jsonb(s) order by s.at desc) from (select at, viewer_name, answers from public.report_v2_survey where owner_id = p_owner order by at desc limit 200) s), '[]'::jsonb),
    'chats', coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (select at, viewer_name, question from public.report_v2_chat_log where owner_id = p_owner order by at desc limit 200) q), '[]'::jsonb));
end $$;

-- Same exposure as the existing report_* functions: callable with the anon key, useless without the server secret.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'report\_v2\_%' loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
  end loop;
end $$;

-- Account tools: signed-in users only (admin functions check cash_admins inside).
revoke all on function public.cash_is_admin() from public, anon;
revoke all on function public.cash_admin_new_invite(text, int, int) from public, anon;
revoke all on function public.cash_admin_invites() from public, anon;
revoke all on function public.cash_admin_revoke_invite(uuid) from public, anon;
revoke all on function public.cash_admin_stats() from public, anon;
revoke all on function public.cash_delete_my_account() from public, anon;
grant execute on function public.cash_is_admin() to authenticated;
grant execute on function public.cash_admin_new_invite(text, int, int) to authenticated;
grant execute on function public.cash_admin_invites() to authenticated;
grant execute on function public.cash_admin_revoke_invite(uuid) to authenticated;
grant execute on function public.cash_admin_stats() to authenticated;
grant execute on function public.cash_delete_my_account() to authenticated;

-- ---------------------------------------------------------------- migrate the existing owner's report (copy, never move)
insert into public.report_owners (user_id, slug, viewer_password_hash)
select a.user_id, 'gabriel', (select viewer_password_hash from public.report_site_config where id = 1)
from public.cash_admins a order by a.user_id limit 1
on conflict (user_id) do nothing;

insert into public.report_v2_access_log (owner_id, at, event, viewer_name, ip, user_agent)
select o.user_id, l.at, l.event, l.viewer_name, l.ip, l.user_agent
from public.report_access_log l cross join public.report_owners o
where o.slug = 'gabriel' and not exists (select 1 from public.report_v2_access_log x where x.owner_id = o.user_id);

insert into public.report_v2_budgets (owner_id, category, monthly, updated_at)
select o.user_id, b.category, b.monthly, b.updated_at from public.report_budgets b cross join public.report_owners o where o.slug = 'gabriel'
on conflict do nothing;

insert into public.report_v2_settings (owner_id, key, value, updated_at)
select o.user_id, s.key, s.value, s.updated_at from public.report_settings s cross join public.report_owners o where o.slug = 'gabriel'
on conflict do nothing;

insert into public.report_v2_survey (owner_id, at, viewer_name, answers)
select o.user_id, s.at, s.viewer_name, s.answers from public.report_survey s cross join public.report_owners o
where o.slug = 'gabriel' and not exists (select 1 from public.report_v2_survey x where x.owner_id = o.user_id);

insert into public.report_v2_chat_log (owner_id, at, viewer_name, question)
select o.user_id, c.at, c.viewer_name, c.question from public.report_chat_log c cross join public.report_owners o
where o.slug = 'gabriel' and not exists (select 1 from public.report_v2_chat_log x where x.owner_id = o.user_id);

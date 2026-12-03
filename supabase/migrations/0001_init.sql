-- 0001_init.sql — gjh-rfps core schema in schema `rfps` (Supabase Postgres, project gjhtest).
-- Forward-only. Apply with `supabase db push` (CI, after human approval) — never from an agent session.
-- Status labels are identical to config/tracks/*.json so the pipeline needs no mapping layer.
-- Writes: service role only, via ingest_batch(). Reads: authenticated users on the app_users allowlist (RLS).

-- ADDITIVE ONLY. Target project "gjhtest" already holds unrelated public tables (RFP, customers, prices, products, profiles,
-- subscriptions, users). This migration creates everything inside the dedicated schema `rfps` and never drops, alters or
-- writes any existing public object. public."RFP" is left untouched; see 0002 (planned) for a read-only import/compat view.
-- PostgREST: add `rfps` to Settings -> API -> Exposed schemas; clients send Accept-Profile / Content-Profile: rfps.

create schema if not exists rfps;
revoke all on schema rfps from public, anon;
grant usage on schema rfps to authenticated, service_role;

-- ---------- enums ----------
create type rfps.track_kind      as enum ('license', 'project');
create type rfps.license_status  as enum ('New', 'Reviewed', 'Curated', 'Pursuing', 'Submitted', 'Won', 'Lost', 'NoBid', 'Closed');
create type rfps.project_status  as enum ('Signal', 'Reviewed', 'Curated', 'Pursuing', 'Won', 'Lost', 'Closed');
create type rfps.source_type     as enum ('email_pattern', 'api', 'rss', 'scrape', 'webhook', 'manual');
create type rfps.run_status      as enum ('running', 'ok', 'partial', 'failed');
create type rfps.app_role        as enum ('viewer', 'editor', 'admin');

-- ---------- registry mirrors (JSON files in the repo stay the source of truth; scripts/seed-supabase.mjs syncs them) ----------
create table rfps.partners (
  id          text primary key,
  name        text not null,
  priority    numeric not null default 3,
  status      text,
  config      jsonb not null default '{}',
  updated_at  timestamptz not null default now()
);

create table rfps.sources (
  id          text primary key,
  name        text not null,
  type        rfps.source_type not null,
  track       rfps.track_kind not null,
  partner_id  text,                       -- soft reference to partners.id (no FK: ingest must never fail on registry drift)
  enabled     boolean not null default true,
  priority    numeric not null default 3,
  config      jsonb not null default '{}',
  updated_at  timestamptz not null default now()
);

-- ---------- runs ----------
create table rfps.runs (
  id                uuid primary key default gen_random_uuid(),
  workflow          text not null,
  source_id         text,
  status            rfps.run_status not null default 'running',
  started_at        timestamptz not null default now(),
  finished_at       timestamptz,
  counts            jsonb not null default '{}',
  error             text,
  n8n_execution_id  text
);
create index runs_started on rfps.runs (started_at desc);

-- ---------- Licenses track ----------
create table rfps.opportunities_license (
  unique_id              text primary key,
  title                  text not null default '',
  agency                 text,
  source                 text,
  source_id              text,
  link                   text,
  posted_date            date,
  due_date               date,
  estimated_value        numeric,
  naics_keywords         text,
  setaside_license_type  text,
  status                 rfps.license_status not null default 'New',
  status_locked          boolean not null default false,  -- set by a human edit (phase 5); pipeline then keeps the human status
  fit_score              int check (fit_score between 0 and 100),
  partner_id             text,
  partner_ref            text,
  partner_status         text,
  notes                  text,
  drive_link             text,
  clickup_task_id        text,
  last_checked           timestamptz,
  raw                    jsonb,                         -- purged after 90 days (purge_raw)
  first_seen             timestamptz not null default now(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index license_status_due on rfps.opportunities_license (status, due_date);
create index license_score on rfps.opportunities_license (fit_score desc);
create index license_partner on rfps.opportunities_license (partner_id);

-- ---------- Projects track ----------
create table rfps.projects (
  unique_id         text primary key,
  title             text not null default '',
  customer          text,
  partner_id        text,
  engagement_type   text,
  stage             text,
  source            text,
  source_id         text,
  link              text,
  first_seen_date   date,
  last_activity     date,
  next_step         text,
  due_date          date,
  estimated_value   numeric,
  fit_score         int check (fit_score between 0 and 100),
  status            rfps.project_status not null default 'Signal',
  status_locked     boolean not null default false,
  partner_ref       text,
  notes             text,
  drive_link        text,
  clickup_task_id   text,
  last_checked      timestamptz,
  raw               jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index projects_status on rfps.projects (status, last_activity desc);
create index projects_partner on rfps.projects (partner_id);

-- ---------- partner signals (program / enablement notices that are not deals) ----------
create table rfps.partner_signals (
  id                 uuid primary key default gen_random_uuid(),
  partner_id         text not null,
  source_id          text,
  message_ref        text unique,
  subject            text,
  summary            text,
  seen_at            timestamptz not null default now(),
  linked_project_id  text references rfps.projects (unique_id) on delete set null
);

-- ---------- change log (append-only) and score history ----------
create table rfps.change_log (
  id          bigint generated always as identity primary key,
  track       rfps.track_kind not null,
  unique_id   text not null,
  field       text not null,
  old_value   text,
  new_value   text,
  source      text,
  actor       text not null default 'pipeline',
  run_id      uuid references rfps.runs (id) on delete set null,
  changed_at  timestamptz not null default now()
);
create index change_log_uid on rfps.change_log (unique_id, changed_at desc);

create table rfps.scores (
  id             bigint generated always as identity primary key,
  track          rfps.track_kind not null,
  unique_id      text not null,
  run_id         uuid references rfps.runs (id) on delete set null,
  total          int not null,
  breakdown      jsonb not null default '{}',
  model_version  text,
  scored_at      timestamptz not null default now()
);
create index scores_uid on rfps.scores (unique_id, scored_at desc);

-- ---------- web-app allowlist ----------
create table rfps.app_users (
  email       text primary key check (email = lower(email)),
  role        rfps.app_role not null default 'viewer',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
insert into rfps.app_users (email, role) values ('george@gjh-inc.com', 'admin') on conflict do nothing;

-- ---------- helpers ----------
create or replace function rfps.is_app_user() returns boolean
language sql stable security definer set search_path = rfps, pg_temp as $$
  select exists (select 1 from rfps.app_users u where u.active and u.email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

create or replace function rfps.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger license_touch before update on rfps.opportunities_license for each row execute function rfps.touch_updated_at();
create trigger projects_touch before update on rfps.projects for each row execute function rfps.touch_updated_at();

-- ---------- RLS: deny by default; allowlisted authenticated users may read; nobody but service_role writes ----------
alter table rfps.partners              enable row level security;
alter table rfps.sources               enable row level security;
alter table rfps.runs                  enable row level security;
alter table rfps.opportunities_license enable row level security;
alter table rfps.projects              enable row level security;
alter table rfps.partner_signals       enable row level security;
alter table rfps.change_log            enable row level security;
alter table rfps.scores                enable row level security;
alter table rfps.app_users             enable row level security;

create policy read_partners  on rfps.partners              for select to authenticated using (rfps.is_app_user());
create policy read_sources   on rfps.sources               for select to authenticated using (rfps.is_app_user());
create policy read_runs      on rfps.runs                  for select to authenticated using (rfps.is_app_user());
create policy read_license   on rfps.opportunities_license for select to authenticated using (rfps.is_app_user());
create policy read_projects  on rfps.projects              for select to authenticated using (rfps.is_app_user());
create policy read_signals   on rfps.partner_signals       for select to authenticated using (rfps.is_app_user());
create policy read_changes   on rfps.change_log            for select to authenticated using (rfps.is_app_user());
create policy read_scores    on rfps.scores                for select to authenticated using (rfps.is_app_user());
create policy read_self      on rfps.app_users             for select to authenticated using (email = lower(coalesce(auth.jwt() ->> 'email', '')));

revoke all on all tables in schema rfps from anon, authenticated;
grant select on all tables in schema rfps to authenticated;
grant all on all tables in schema rfps to service_role;
grant usage, select on all sequences in schema rfps to service_role;

-- ---------- read views (security_invoker so RLS of the caller applies) ----------
create view rfps.v_licenses_open with (security_invoker = true) as
  select * from rfps.opportunities_license where status not in ('Won', 'Lost', 'NoBid', 'Closed');
create view rfps.v_projects_open with (security_invoker = true) as
  select * from rfps.projects where status not in ('Won', 'Lost', 'Closed');
create view rfps.v_due_soon with (security_invoker = true) as
  select 'license'::rfps.track_kind as track, unique_id, title, agency as counterparty, due_date, fit_score, status::text as status
    from rfps.opportunities_license where due_date between current_date and current_date + 14 and status not in ('Won', 'Lost', 'NoBid', 'Closed')
  union all
  select 'project', unique_id, title, customer, due_date, fit_score, status::text
    from rfps.projects where due_date between current_date and current_date + 14 and status not in ('Won', 'Lost', 'Closed');
create view rfps.v_curated_unsynced with (security_invoker = true) as
  select 'license'::rfps.track_kind as track, unique_id, title from rfps.opportunities_license where status = 'Curated' and coalesce(clickup_task_id, '') = ''
  union all
  select 'project', unique_id, title from rfps.projects where status = 'Curated' and coalesce(clickup_task_id, '') = '';
revoke all on rfps.v_licenses_open, rfps.v_projects_open, rfps.v_due_soon, rfps.v_curated_unsynced from anon;
grant select on rfps.v_licenses_open, rfps.v_projects_open, rfps.v_due_soon, rfps.v_curated_unsynced to authenticated;

-- ---------- ingest_batch: the ONLY write path for the pipeline (n8n / scripts via service role) ----------
-- p_rows: array of snake_case row objects (lib/sinks/supabase_store.mjs maps sheet columns -> columns). Empty strings must be null.
-- Upsert on unique_id. Human-owned fields win: status when status_locked, clickup_task_id / drive_link once set.
create or replace function rfps.ingest_batch(p_run_id uuid, p_track rfps.track_kind, p_rows jsonb, p_changes jsonb default '[]', p_scores jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = rfps, pg_temp as $$
declare n_rows int := 0; n_changes int := 0; n_scores int := 0;
begin
  if p_run_id is not null then
    insert into rfps.runs (id, workflow) values (p_run_id, 'ingest_batch') on conflict (id) do nothing;
  end if;

  if p_track = 'license' then
    insert into rfps.opportunities_license as t (unique_id, title, agency, source, source_id, link, posted_date, due_date, estimated_value, naics_keywords,
      setaside_license_type, status, fit_score, partner_id, partner_ref, partner_status, notes, drive_link, clickup_task_id, last_checked, raw)
    select r.unique_id, coalesce(r.title, ''), r.agency, r.source, r.source_id, r.link, r.posted_date, r.due_date, r.estimated_value, r.naics_keywords,
      r.setaside_license_type, coalesce(r.status, 'New'), r.fit_score, r.partner_id, r.partner_ref, r.partner_status, r.notes, r.drive_link, r.clickup_task_id,
      coalesce(r.last_checked, now()), r.raw
    from jsonb_to_recordset(p_rows) as r(unique_id text, title text, agency text, source text, source_id text, link text, posted_date date, due_date date,
      estimated_value numeric, naics_keywords text, setaside_license_type text, status rfps.license_status, fit_score int, partner_id text, partner_ref text,
      partner_status text, notes text, drive_link text, clickup_task_id text, last_checked timestamptz, raw jsonb)
    where r.unique_id is not null
    on conflict (unique_id) do update set
      title = excluded.title, agency = excluded.agency, source = excluded.source, source_id = excluded.source_id, link = excluded.link,
      posted_date = excluded.posted_date, due_date = excluded.due_date, estimated_value = excluded.estimated_value, naics_keywords = excluded.naics_keywords,
      setaside_license_type = excluded.setaside_license_type,
      status = case when t.status_locked then t.status else excluded.status end,
      fit_score = excluded.fit_score, partner_id = excluded.partner_id, partner_ref = excluded.partner_ref, partner_status = excluded.partner_status,
      notes = excluded.notes, drive_link = coalesce(nullif(t.drive_link, ''), excluded.drive_link),
      clickup_task_id = coalesce(nullif(t.clickup_task_id, ''), excluded.clickup_task_id), last_checked = excluded.last_checked,
      raw = coalesce(excluded.raw, t.raw);
    get diagnostics n_rows = row_count;
  else
    insert into rfps.projects as t (unique_id, title, customer, partner_id, engagement_type, stage, source, source_id, link, first_seen_date, last_activity,
      next_step, due_date, estimated_value, fit_score, status, partner_ref, notes, drive_link, clickup_task_id, last_checked, raw)
    select r.unique_id, coalesce(r.title, ''), r.customer, r.partner_id, r.engagement_type, r.stage, r.source, r.source_id, r.link, r.first_seen_date, r.last_activity,
      r.next_step, r.due_date, r.estimated_value, r.fit_score, coalesce(r.status, 'Signal'), r.partner_ref, r.notes, r.drive_link, r.clickup_task_id,
      coalesce(r.last_checked, now()), r.raw
    from jsonb_to_recordset(p_rows) as r(unique_id text, title text, customer text, partner_id text, engagement_type text, stage text, source text, source_id text,
      link text, first_seen_date date, last_activity date, next_step text, due_date date, estimated_value numeric, fit_score int, status rfps.project_status,
      partner_ref text, notes text, drive_link text, clickup_task_id text, last_checked timestamptz, raw jsonb)
    where r.unique_id is not null
    on conflict (unique_id) do update set
      title = excluded.title, customer = excluded.customer, partner_id = excluded.partner_id, engagement_type = excluded.engagement_type, stage = excluded.stage,
      source = excluded.source, source_id = excluded.source_id, link = excluded.link, first_seen_date = coalesce(t.first_seen_date, excluded.first_seen_date),
      last_activity = excluded.last_activity, next_step = excluded.next_step, due_date = excluded.due_date, estimated_value = excluded.estimated_value,
      fit_score = excluded.fit_score, status = case when t.status_locked then t.status else excluded.status end, partner_ref = excluded.partner_ref,
      notes = excluded.notes, drive_link = coalesce(nullif(t.drive_link, ''), excluded.drive_link),
      clickup_task_id = coalesce(nullif(t.clickup_task_id, ''), excluded.clickup_task_id), last_checked = excluded.last_checked, raw = coalesce(excluded.raw, t.raw);
    get diagnostics n_rows = row_count;
  end if;

  insert into rfps.change_log (track, unique_id, field, old_value, new_value, source, run_id, changed_at)
  select coalesce(c.track, p_track), c.unique_id, c.field, c.old_value, c.new_value, c.source, p_run_id, coalesce(c.changed_at, now())
  from jsonb_to_recordset(coalesce(p_changes, '[]')) as c(track rfps.track_kind, unique_id text, field text, old_value text, new_value text, source text, changed_at timestamptz)
  where c.unique_id is not null and c.field is not null;
  get diagnostics n_changes = row_count;

  insert into rfps.scores (track, unique_id, run_id, total, breakdown, model_version)
  select p_track, s.unique_id, p_run_id, s.total, coalesce(s.breakdown, '{}'), s.model_version
  from jsonb_to_recordset(coalesce(p_scores, '[]')) as s(unique_id text, total int, breakdown jsonb, model_version text)
  where s.unique_id is not null and s.total is not null;
  get diagnostics n_scores = row_count;

  return jsonb_build_object('track', p_track, 'rows', n_rows, 'changes', n_changes, 'scores', n_scores);
end $$;

-- registry sync (service role): upsert partners/sources from the repo JSON
create or replace function rfps.sync_registry(p_partners jsonb, p_sources jsonb)
returns jsonb language plpgsql security definer set search_path = rfps, pg_temp as $$
declare np int; ns int;
begin
  insert into rfps.partners (id, name, priority, status, config, updated_at)
  select p->>'id', coalesce(p->>'name', p->>'id'), coalesce((p->>'priority')::numeric, 3), p->>'status', p, now() from jsonb_array_elements(p_partners) p
  on conflict (id) do update set name = excluded.name, priority = excluded.priority, status = excluded.status, config = excluded.config, updated_at = now();
  get diagnostics np = row_count;
  insert into rfps.sources (id, name, type, track, partner_id, enabled, priority, config, updated_at)
  select s->>'id', coalesce(s->>'name', s->>'id'), (s->>'type')::rfps.source_type, (s->>'track')::rfps.track_kind, nullif(s->>'partner', ''),
         coalesce((s->>'enabled')::boolean, true), coalesce((s->>'priority')::numeric, 3), s, now() from jsonb_array_elements(p_sources) s
  on conflict (id) do update set name = excluded.name, type = excluded.type, track = excluded.track, partner_id = excluded.partner_id, enabled = excluded.enabled,
         priority = excluded.priority, config = excluded.config, updated_at = now();
  get diagnostics ns = row_count;
  return jsonb_build_object('partners', np, 'sources', ns);
end $$;

-- retention: drop raw email-derived payloads after 90 days (schedule via pg_cron or the n8n daily workflow)
create or replace function rfps.purge_raw(p_days int default 90) returns jsonb
language plpgsql security definer set search_path = rfps, pg_temp as $$
declare a int; b int;
begin
  update rfps.opportunities_license set raw = null where raw is not null and first_seen < now() - make_interval(days => p_days); get diagnostics a = row_count;
  update rfps.projects set raw = null where raw is not null and created_at < now() - make_interval(days => p_days); get diagnostics b = row_count;
  return jsonb_build_object('license', a, 'project', b);
end $$;

revoke all on function rfps.ingest_batch(uuid, rfps.track_kind, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function rfps.sync_registry(jsonb, jsonb) from public, anon, authenticated;
revoke all on function rfps.purge_raw(int) from public, anon, authenticated;
grant execute on function rfps.ingest_batch(uuid, rfps.track_kind, jsonb, jsonb, jsonb) to service_role;
grant execute on function rfps.sync_registry(jsonb, jsonb) to service_role;
grant execute on function rfps.purge_raw(int) to service_role;
revoke all on function rfps.is_app_user() from public, anon;
grant execute on function rfps.is_app_user() to authenticated;

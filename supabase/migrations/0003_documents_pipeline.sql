-- 0003_documents_pipeline.sql — documents + details by category, daily-delta cursors/run log/content hashes, 6-month pipeline view.
-- ADDITIVE ONLY: new objects in schema `rfps` (+ one guarded private Storage bucket `rfp-docs`). Never drops/alters existing objects.
-- Credentials are never stored here: sources.config may hold auth.credential_ref (a NAME of an n8n credential / GitHub secret / vault entry) only.

-- ---------- enums ----------
create type rfps.doc_category     as enum ('solicitation', 'amendment', 'q_and_a', 'pricing', 'specs_sow', 'forms_certs', 'submission', 'award', 'correspondence', 'other');
create type rfps.detail_category  as enum ('contacts', 'dates', 'requirements', 'evaluation', 'set_aside', 'licenses', 'pricing', 'other');
create type rfps.storage_provider as enum ('supabase', 'r2', 'external_link');

-- one FK cannot span opportunities_license and projects, so references are validated by trigger
create or replace function rfps.check_opportunity_ref() returns trigger language plpgsql set search_path = rfps, pg_temp as $$
begin
  if new.track = 'license' and not exists (select 1 from rfps.opportunities_license where unique_id = new.unique_id)
     or new.track = 'project' and not exists (select 1 from rfps.projects where unique_id = new.unique_id) then
    raise exception 'unknown % opportunity %', new.track, new.unique_id using errcode = '23503';
  end if;
  return new;
end $$;

-- ---------- documents ----------
create table rfps.documents (
  id                 bigint generated always as identity primary key,
  track              rfps.track_kind not null,
  unique_id          text not null,
  category           rfps.doc_category not null default 'other',
  filename           text not null,
  mime               text,
  size_bytes         bigint,
  sha256             text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  storage_provider   rfps.storage_provider not null default 'supabase',
  storage_path       text,
  source_url         text,
  source_id          text,
  source_message_id  text,
  version            int not null default 1,
  fetched_at         timestamptz not null default now(),
  run_id             uuid references rfps.runs (id) on delete set null,
  created_at         timestamptz not null default now()
);
create unique index documents_dedupe on rfps.documents (unique_id, sha256) where sha256 is not null;
create unique index documents_link_dedupe on rfps.documents (unique_id, source_url) where sha256 is null and source_url is not null;
create index documents_opp on rfps.documents (track, unique_id, category);
create trigger documents_ref before insert or update of track, unique_id on rfps.documents for each row execute function rfps.check_opportunity_ref();

-- ---------- details by category ----------
create table rfps.opportunity_details (
  track       rfps.track_kind not null,
  unique_id   text not null,
  category    rfps.detail_category not null,
  data        jsonb not null default '{}',
  source      text,
  updated_at  timestamptz not null default now(),
  primary key (track, unique_id, category)
);
create trigger details_ref before insert or update of track, unique_id on rfps.opportunity_details for each row execute function rfps.check_opportunity_ref();

-- ---------- daily delta: cursors, per-source runs, content hashes ----------
create table rfps.source_cursors (
  key          text primary key,                 -- 'source:<id>' or 'mailbox:<id>'
  cursor       jsonb not null default '{}',      -- e.g. {"since":"2026-12-01T12:00:00Z"} or {"historyId":"…"}
  last_run_id  uuid references rfps.runs (id) on delete set null,
  last_status  rfps.run_status,
  last_ok_at   timestamptz,
  updated_at   timestamptz not null default now()
);
create table rfps.source_runs (
  id           bigint generated always as identity primary key,
  run_id       uuid not null references rfps.runs (id) on delete cascade,
  key          text not null,
  status       rfps.run_status not null default 'running',
  counts       jsonb not null default '{}',      -- fetched/new/changed/closed/unchanged/docs/api_calls
  error        text,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index source_runs_key on rfps.source_runs (key, started_at desc);
create table rfps.opportunity_hashes (
  track         rfps.track_kind not null,
  unique_id     text not null,
  content_hash  text not null,
  status        text,
  last_seen_at  timestamptz not null default now(),
  last_run_id   uuid references rfps.runs (id) on delete set null,
  primary key (track, unique_id)
);

-- ---------- RLS (same allowlist model) ----------
alter table rfps.documents           enable row level security;
alter table rfps.opportunity_details enable row level security;
alter table rfps.source_cursors      enable row level security;
alter table rfps.source_runs         enable row level security;
alter table rfps.opportunity_hashes  enable row level security;
create policy read_documents on rfps.documents           for select to authenticated using (rfps.is_app_user());
create policy read_details   on rfps.opportunity_details for select to authenticated using (rfps.is_app_user());
create policy read_src_runs  on rfps.source_runs         for select to authenticated using (rfps.is_app_user());
grant select on rfps.documents, rfps.opportunity_details, rfps.source_runs to authenticated;
grant all on rfps.documents, rfps.opportunity_details, rfps.source_cursors, rfps.source_runs, rfps.opportunity_hashes to service_role;
grant usage, select on all sequences in schema rfps to service_role;

-- ---------- RPCs (service role) ----------
-- Dedupe by (unique_id, sha256); same filename+category with new content -> version+1. Returns {id, version, duplicate, storage_path}.
create or replace function rfps.register_document(p_doc jsonb, p_run_id uuid default null)
returns jsonb language plpgsql security definer set search_path = rfps, pg_temp as $$
declare d record; v int; existing rfps.documents; new_id bigint;
begin
  select * into d from jsonb_to_record(p_doc) as x(track rfps.track_kind, unique_id text, category rfps.doc_category, filename text, mime text, size_bytes bigint,
    sha256 text, storage_provider rfps.storage_provider, storage_path text, source_url text, source_id text, source_message_id text);
  if d.sha256 is not null then select * into existing from rfps.documents where unique_id = d.unique_id and sha256 = d.sha256;
  elsif d.source_url is not null then select * into existing from rfps.documents where unique_id = d.unique_id and sha256 is null and source_url = d.source_url; end if;
  if existing.id is not null then
    return jsonb_build_object('id', existing.id, 'version', existing.version, 'duplicate', true, 'storage_path', existing.storage_path);
  end if;
  select coalesce(max(version), 0) + 1 into v from rfps.documents where unique_id = d.unique_id and category = coalesce(d.category, 'other') and filename = d.filename;
  if p_run_id is not null then insert into rfps.runs (id, workflow) values (p_run_id, 'register_document') on conflict (id) do nothing; end if;
  insert into rfps.documents (track, unique_id, category, filename, mime, size_bytes, sha256, storage_provider, storage_path, source_url, source_id, source_message_id, version, run_id)
  values (d.track, d.unique_id, coalesce(d.category, 'other'), d.filename, d.mime, d.size_bytes, d.sha256, coalesce(d.storage_provider, 'supabase'),
    replace(coalesce(d.storage_path, ''), '{version}', v::text), d.source_url, d.source_id, d.source_message_id, v, p_run_id)
  returning id into new_id;
  return jsonb_build_object('id', new_id, 'version', v, 'duplicate', false, 'storage_path', replace(coalesce(d.storage_path, ''), '{version}', v::text));
end $$;

-- Merge-upsert of one detail category (jsonb ||).
create or replace function rfps.upsert_details(p_track rfps.track_kind, p_unique_id text, p_category rfps.detail_category, p_data jsonb, p_source text default null)
returns void language sql security definer set search_path = rfps, pg_temp as $$
  insert into rfps.opportunity_details as t (track, unique_id, category, data, source) values (p_track, p_unique_id, p_category, coalesce(p_data, '{}'), p_source)
  on conflict (track, unique_id, category) do update set data = t.data || excluded.data, source = coalesce(excluded.source, t.source), updated_at = now();
$$;
revoke all on function rfps.register_document(jsonb, uuid) from public;
revoke all on function rfps.upsert_details(rfps.track_kind, text, rfps.detail_category, jsonb, text) from public;
grant execute on function rfps.register_document(jsonb, uuid) to service_role;
grant execute on function rfps.upsert_details(rfps.track_kind, text, rfps.detail_category, jsonb, text) to service_role;

-- ---------- 6-month pipeline (same rules as core/90_pipeline6.js; params mirror config/pipeline.json -> pipeline_6mo) ----------
create or replace view rfps.v_pipeline_6mo with (security_invoker = true) as
with base as (
  select 'license'::text as track, l.unique_id, l.title, l.agency as org, l.link, l.due_date, l.status::text as status, null::text as stage,
         coalesce(l.fit_score, 0) as fit_score, null::text as next_step
  from rfps.opportunities_license l
  where l.status not in ('Won', 'Lost', 'NoBid', 'Closed')
    and ((l.due_date >= current_date and l.due_date < (current_date + interval '6 months')::date) or (l.due_date is null and coalesce(l.fit_score, 0) >= 40))
  union all
  select 'project', p.unique_id, p.title, coalesce(p.customer, p.partner_id), p.link, p.due_date, p.status::text, p.stage,
         coalesce(p.fit_score, 0), p.next_step
  from rfps.projects p
  where p.status not in ('Won', 'Lost', 'Closed')
    and ((p.due_date >= current_date and p.due_date < (current_date + interval '6 months')::date)
         or (p.due_date is null and p.stage in ('Registered', 'Qualified', 'Proposal', 'PoC', 'Negotiation')))
), scored as (
  select b.*, (b.due_date - current_date) as days_left,
         case when b.due_date is null then 0 when b.due_date - current_date <= 14 then 15 when b.due_date - current_date <= 30 then 10
              when b.due_date - current_date <= 60 then 5 else 0 end as urgency_bonus
  from base b
)
select s.track, s.unique_id, s.title, s.org, s.link, s.due_date, s.days_left, s.status, s.stage, s.fit_score, s.urgency_bonus,
       s.fit_score + s.urgency_bonus as priority,
       coalesce(to_char(s.due_date, 'YYYY-MM'), 'undated') as month_bucket,
       case
         when s.track = 'project' and coalesce(s.next_step, '') <> '' then s.next_step
         when s.track = 'project' and s.stage = 'Registered' then 'Advance registration with partner; confirm customer contact'
         when s.track = 'project' and s.stage = 'Qualified' then 'Send proposal / SOW'
         when s.track = 'project' and s.stage = 'Proposal' then 'Follow up on proposal decision'
         when s.track = 'project' and s.stage = 'PoC' then 'Run PoC against agreed success criteria'
         when s.track = 'project' then 'Qualify opportunity'
         when s.unique_id like 'ZOOM-DR-%' and s.status = 'New' then 'Confirm DR approval with Zoom partner team and customer timeline (close/expiry ' || coalesce(s.due_date::text, 'n/a') || ')'
         when s.due_date is null then 'Confirm solicitation and due date'
         when s.status = 'Submitted' then 'Await award decision'
         when s.status = 'Pursuing' then 'Finalize and submit by ' || s.due_date::text
         when s.status in ('Reviewed', 'Curated') then 'Prepare response; due ' || s.due_date::text
         else 'Review documents and decide go/no-go by ' || greatest(current_date, s.due_date - 7)::text
       end as next_action,
       (select count(*) from rfps.documents d where d.unique_id = s.unique_id)::int as documents
from scored s
order by month_bucket, priority desc;
grant select on rfps.v_pipeline_6mo to authenticated;

-- ---------- Storage: private bucket rfp-docs (guarded: only when Supabase Storage is present) ----------
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('rfp-docs', 'rfp-docs', false) on conflict (id) do nothing;
  end if;
  if to_regclass('storage.objects') is not null and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'rfp_docs_read_allowlisted') then
    execute $p$create policy rfp_docs_read_allowlisted on storage.objects for select to authenticated using (bucket_id = 'rfp-docs' and rfps.is_app_user())$p$;
  end if;
end $$;

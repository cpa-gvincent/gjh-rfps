-- 0007_documents_evidence.sql — canonical documents, evidence, milestones, analysis, gaps, partner plans and review state.
-- ADDITIVE ONLY: extends rfps.opportunity_path and adds new tables in schema rfps. Never alters legacy opportunity tables.
-- Milestones include the official deadline separately from the first alert date on opportunity_source.

-- ---------- enums ----------
create type rfps.path_owner_kind as enum ('gjh', 'partner', 'joint');
create type rfps.milestone_kind as enum ('posted', 'questions_due', 'site_visit', 'response_due', 'award', 'expiry', 'alert', 'other');
create type rfps.verification_status as enum ('unverified', 'cited', 'human_confirmed');
create type rfps.document_link_kind as enum ('opportunity', 'path', 'milestone', 'evidence', 'other');
create type rfps.gap_severity as enum ('low', 'medium', 'high', 'critical');
create type rfps.gap_status as enum ('open', 'resolved', 'waived');
create type rfps.partner_plan_status as enum ('not_started', 'submitted', 'approved', 'denied', 'not_required');
create type rfps.blocker_status as enum ('open', 'resolved', 'waived');
create type rfps.staleness_subject as enum ('document_version', 'analysis_run', 'deadline', 'other');
create type rfps.staleness_status as enum ('active', 'cleared');

-- ---------- route ownership on a path ----------
alter table rfps.opportunity_path add column if not exists owner_kind rfps.path_owner_kind not null default 'gjh';
alter table rfps.opportunity_path add column if not exists partner_id text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'opportunity_path_owner_partner_chk') then
    alter table rfps.opportunity_path add constraint opportunity_path_owner_partner_chk
      check (owner_kind = 'gjh' or coalesce(length(btrim(partner_id)), 0) > 0);
  end if;
end $$;
create index opportunity_path_owner on rfps.opportunity_path (owner_kind, partner_id) where deleted_at is null;

-- ---------- documents: immutable versions + legacy mapping ----------
create table rfps.document_asset (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references rfps.opportunity (id) on delete restrict,
  path_id        uuid,
  asset_key      text not null,
  category       rfps.doc_category not null default 'other',
  filename       text not null,
  label          text,
  deleted_at     timestamptz,
  deleted_reason text,
  created_at     timestamptz not null default now(),
  constraint document_asset_key_key unique (asset_key),
  constraint document_asset_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint document_asset_filename_chk check (length(btrim(filename)) between 1 and 400),
  constraint document_asset_delete_chk check (
    (deleted_at is null and deleted_reason is null)
    or (deleted_at is not null and coalesce(length(btrim(deleted_reason)), 0) > 0)
  )
);
create index document_asset_opportunity on rfps.document_asset (opportunity_id, category) where deleted_at is null;

create table rfps.document_version (
  id                 uuid primary key default gen_random_uuid(),
  asset_id           uuid not null references rfps.document_asset (id) on delete restrict,
  version            int not null,
  filename           text not null,
  mime               text,
  size_bytes         bigint,
  sha256             text,
  storage_provider   rfps.storage_provider not null default 'supabase',
  storage_path       text,
  source_url         text,
  source_id          text,
  source_message_id  text,
  fetched_at         timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  created_by         text not null default 'pipeline',
  constraint document_version_number_chk check (version > 0),
  constraint document_version_filename_chk check (length(btrim(filename)) between 1 and 400),
  constraint document_version_size_chk check (size_bytes is null or size_bytes >= 0),
  constraint document_version_sha_chk check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  constraint document_version_key unique (asset_id, version),
  constraint document_version_sha_key unique (asset_id, sha256)
);
create index document_version_asset on rfps.document_version (asset_id, version desc);

create table rfps.document_legacy_link (
  document_id         bigint primary key references rfps.documents (id) on delete restrict,
  document_version_id uuid not null references rfps.document_version (id) on delete restrict,
  created_at          timestamptz not null default now(),
  constraint document_legacy_link_version_key unique (document_version_id)
);

-- ---------- analysis ----------
create table rfps.analysis_run (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null references rfps.opportunity (id) on delete restrict,
  path_id         uuid,
  source          text not null default 'local',
  external_run_id text,
  status          rfps.run_status not null default 'running',
  model           text,
  input_hash      text,
  summary         text,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  created_by      text not null default 'pipeline',
  created_at      timestamptz not null default now(),
  constraint analysis_run_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict
);
create unique index analysis_run_external_key on rfps.analysis_run (source, external_run_id)
  where external_run_id is not null;
create index analysis_run_opportunity on rfps.analysis_run (opportunity_id, started_at desc);

create table rfps.evidence (
  id                  uuid primary key default gen_random_uuid(),
  opportunity_id      uuid not null references rfps.opportunity (id) on delete restrict,
  path_id             uuid,
  document_version_id uuid references rfps.document_version (id) on delete restrict,
  claim               text not null,
  quote               text,
  source_url          text,
  source_id           text,
  page_ref            text,
  captured_at         timestamptz not null default now(),
  verification        rfps.verification_status not null default 'cited',
  created_at          timestamptz not null default now(),
  created_by          text not null default 'pipeline',
  constraint evidence_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint evidence_claim_chk check (length(btrim(claim)) between 1 and 2000)
);
create index evidence_opportunity on rfps.evidence (opportunity_id, path_id);

-- ---------- official deadlines and other milestones ----------
create table rfps.milestone (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null references rfps.opportunity (id) on delete restrict,
  path_id         uuid,
  kind            rfps.milestone_kind not null,
  occurs_on       date,
  occurs_at       timestamptz,
  timezone        text not null default 'America/Chicago',
  label           text,
  source_id       text,
  source_url      text,
  citation        text,
  evidence_id     uuid references rfps.evidence (id) on delete restrict,
  verification    rfps.verification_status not null default 'unverified',
  superseded_by_id uuid references rfps.milestone (id) on delete restrict,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      text not null default 'pipeline',
  constraint milestone_id_opportunity_key unique (id, opportunity_id),
  constraint milestone_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint milestone_date_chk check (occurs_on is not null or occurs_at is not null),
  constraint milestone_supersede_chk check (superseded_by_id is null or superseded_by_id <> id)
);
create unique index milestone_official_deadline on rfps.milestone (path_id)
  where kind = 'response_due' and superseded_by_id is null;
create index milestone_opportunity on rfps.milestone (opportunity_id, kind, occurs_on);
create trigger milestone_touch before update on rfps.milestone for each row execute function rfps.touch_updated_at();

create table rfps.document_link (
  id                  uuid primary key default gen_random_uuid(),
  document_version_id uuid not null references rfps.document_version (id) on delete restrict,
  opportunity_id      uuid not null references rfps.opportunity (id) on delete restrict,
  path_id             uuid,
  milestone_id        uuid,
  link_kind           rfps.document_link_kind not null default 'opportunity',
  created_at          timestamptz not null default now(),
  constraint document_link_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint document_link_milestone_fk foreign key (milestone_id, opportunity_id)
    references rfps.milestone (id, opportunity_id) on delete restrict,
  constraint document_link_milestone_chk check (link_kind <> 'milestone' or milestone_id is not null)
);
create index document_link_opportunity on rfps.document_link (opportunity_id, path_id);
create index document_link_version on rfps.document_link (document_version_id);

-- ---------- fit, gaps, partner and review state ----------
create table rfps.fit_assessment (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null references rfps.opportunity (id) on delete restrict,
  path_id         uuid,
  analysis_run_id uuid references rfps.analysis_run (id) on delete restrict,
  score           int,
  summary         text,
  model_version   text,
  is_current      boolean not null default false,
  created_at      timestamptz not null default now(),
  created_by      text not null default 'pipeline',
  constraint fit_assessment_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint fit_assessment_score_chk check (score is null or score between 0 and 100)
);
create unique index fit_assessment_current on rfps.fit_assessment (path_id) where is_current;

create table rfps.fit_gap (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null references rfps.opportunity (id) on delete restrict,
  path_id         uuid,
  assessment_id   uuid references rfps.fit_assessment (id) on delete restrict,
  evidence_id     uuid references rfps.evidence (id) on delete restrict,
  code            text not null,
  label           text not null,
  detail          text,
  severity        rfps.gap_severity not null default 'medium',
  mandatory       boolean not null default false,
  status          rfps.gap_status not null default 'open',
  owner           text,
  resolution      text,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint fit_gap_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint fit_gap_code_chk check (length(btrim(code)) between 1 and 120),
  constraint fit_gap_label_chk check (length(btrim(label)) between 1 and 400)
);
create index fit_gap_opportunity on rfps.fit_gap (opportunity_id, status, severity);

create table rfps.partner_plan (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null references rfps.opportunity (id) on delete restrict,
  path_id         uuid,
  partner_id      text not null,
  status          rfps.partner_plan_status not null default 'not_started',
  deal_reg_ref    text,
  contact         text,
  evidence_id     uuid references rfps.evidence (id) on delete restrict,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint partner_plan_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint partner_plan_partner_chk check (length(btrim(partner_id)) between 1 and 120),
  constraint partner_plan_key unique (path_id, partner_id)
);
create trigger partner_plan_touch before update on rfps.partner_plan for each row execute function rfps.touch_updated_at();

create table rfps.blocker (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null references rfps.opportunity (id) on delete restrict,
  path_id         uuid,
  title           text not null,
  detail          text,
  owner           text,
  status          rfps.blocker_status not null default 'open',
  evidence_id     uuid references rfps.evidence (id) on delete restrict,
  resolution      text,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint blocker_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint blocker_title_chk check (length(btrim(title)) between 1 and 400)
);
create index blocker_opportunity on rfps.blocker (opportunity_id, status);

create table rfps.staleness (
  id                    uuid primary key default gen_random_uuid(),
  opportunity_id        uuid not null references rfps.opportunity (id) on delete restrict,
  path_id               uuid,
  subject_kind          rfps.staleness_subject not null,
  document_version_id   uuid references rfps.document_version (id) on delete restrict,
  analysis_run_id       uuid references rfps.analysis_run (id) on delete restrict,
  replacement_version_id uuid references rfps.document_version (id) on delete restrict,
  reason                text not null,
  detected_at           timestamptz not null default now(),
  status                rfps.staleness_status not null default 'active',
  cleared_at            timestamptz,
  cleared_by            text,
  cleared_reason        text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint staleness_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint staleness_reason_chk check (length(btrim(reason)) between 1 and 1000),
  constraint staleness_subject_chk check (
    (subject_kind = 'document_version' and document_version_id is not null)
    or (subject_kind = 'analysis_run' and analysis_run_id is not null)
    or subject_kind in ('deadline', 'other')
  )
);
create unique index staleness_active on rfps.staleness (path_id) where status = 'active';
create index staleness_opportunity on rfps.staleness (opportunity_id, status);
create trigger staleness_touch before update on rfps.staleness for each row execute function rfps.touch_updated_at();

create table rfps.activity_event (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references rfps.opportunity (id) on delete restrict,
  path_id        uuid,
  event_type     text not null,
  actor          text not null default 'pipeline',
  summary        text not null,
  source         text,
  payload        jsonb not null default '{}',
  created_at     timestamptz not null default now(),
  constraint activity_event_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint activity_event_type_chk check (length(btrim(event_type)) between 1 and 80),
  constraint activity_event_summary_chk check (length(btrim(summary)) between 1 and 2000)
);
create index activity_event_opportunity on rfps.activity_event (opportunity_id, created_at desc);

-- immutable document versions and audit events
create or replace function rfps.reject_immutable_row() returns trigger
language plpgsql set search_path = rfps, pg_temp as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end $$;
create trigger document_version_immutable before update or delete on rfps.document_version
  for each row execute function rfps.reject_immutable_row();
create trigger activity_event_immutable before update or delete on rfps.activity_event
  for each row execute function rfps.reject_immutable_row();

-- ---------- RLS ----------
alter table rfps.document_asset       enable row level security;
alter table rfps.document_version     enable row level security;
alter table rfps.document_legacy_link enable row level security;
alter table rfps.document_link        enable row level security;
alter table rfps.analysis_run         enable row level security;
alter table rfps.evidence             enable row level security;
alter table rfps.milestone            enable row level security;
alter table rfps.fit_assessment       enable row level security;
alter table rfps.fit_gap              enable row level security;
alter table rfps.partner_plan         enable row level security;
alter table rfps.blocker              enable row level security;
alter table rfps.staleness            enable row level security;
alter table rfps.activity_event       enable row level security;

create policy read_document_asset on rfps.document_asset for select to authenticated
  using (
    rfps.is_app_user()
    and deleted_at is null
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
  );
create policy read_document_version on rfps.document_version for select to authenticated
  using (
    rfps.is_app_user()
    and exists (
      select 1 from rfps.document_asset a
      join rfps.opportunity o on o.id = a.opportunity_id
      where a.id = asset_id and a.deleted_at is null and o.deleted_at is null
    )
  );
create policy read_document_legacy_link on rfps.document_legacy_link for select to authenticated
  using (
    rfps.is_app_user()
    and exists (
      select 1 from rfps.document_version v
      join rfps.document_asset a on a.id = v.asset_id
      join rfps.opportunity o on o.id = a.opportunity_id
      where v.id = document_version_id and a.deleted_at is null and o.deleted_at is null
    )
  );
create policy read_document_link on rfps.document_link for select to authenticated
  using (
    rfps.is_app_user()
    and exists (
      select 1 from rfps.document_version v
      join rfps.document_asset a on a.id = v.asset_id
      join rfps.opportunity o on o.id = a.opportunity_id
      where v.id = document_version_id and a.deleted_at is null and o.deleted_at is null
    )
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_analysis_run on rfps.analysis_run for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_evidence on rfps.evidence for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_milestone on rfps.milestone for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_fit_assessment on rfps.fit_assessment for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_fit_gap on rfps.fit_gap for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_partner_plan on rfps.partner_plan for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_blocker on rfps.blocker for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_staleness on rfps.staleness for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );
create policy read_activity_event on rfps.activity_event for select to authenticated
  using (
    rfps.is_app_user()
    and exists (select 1 from rfps.opportunity o where o.id = opportunity_id and o.deleted_at is null)
    and (path_id is null or exists (select 1 from rfps.opportunity_path p where p.id = path_id and p.deleted_at is null))
  );

revoke all on rfps.document_asset, rfps.document_version, rfps.document_legacy_link, rfps.document_link,
  rfps.analysis_run, rfps.evidence, rfps.milestone, rfps.fit_assessment, rfps.fit_gap, rfps.partner_plan,
  rfps.blocker, rfps.staleness, rfps.activity_event from public, anon, authenticated;
grant select on rfps.document_asset, rfps.document_version, rfps.document_legacy_link, rfps.document_link,
  rfps.analysis_run, rfps.evidence, rfps.milestone, rfps.fit_assessment, rfps.fit_gap, rfps.partner_plan,
  rfps.blocker, rfps.staleness, rfps.activity_event to authenticated;
grant all on rfps.document_asset, rfps.document_version, rfps.document_legacy_link, rfps.document_link,
  rfps.analysis_run, rfps.evidence, rfps.milestone, rfps.fit_assessment, rfps.fit_gap, rfps.partner_plan,
  rfps.blocker, rfps.staleness, rfps.activity_event to service_role;
grant usage on type rfps.path_owner_kind, rfps.milestone_kind, rfps.verification_status, rfps.document_link_kind,
  rfps.gap_severity, rfps.gap_status, rfps.partner_plan_status, rfps.blocker_status, rfps.staleness_subject,
  rfps.staleness_status to authenticated, service_role;

-- 0009_opportunity_backfill.sql — deterministic, idempotent backfill from the legacy license/project tables.
-- ADDITIVE ONLY: never updates or deletes the legacy rows. Re-running must not duplicate canonical rows.
-- Legacy rows keep their unique_id/status/due_date/link; stable canonical public IDs are derived from track + unique_id.

-- ---------- opportunities from licenses ----------
insert into rfps.opportunity (public_id, track, title, lifecycle, canonical_url, created_at, updated_at)
select
  'OPP-L-' || upper(substr(md5('license:' || l.unique_id), 1, 16)),
  'license'::rfps.track_kind,
  coalesce(l.title, ''),
  case l.status
    when 'New' then 'signal'
    when 'Reviewed' then 'reviewing'
    when 'Curated' then 'reviewing'
    when 'Pursuing' then 'pursuing'
    when 'Submitted' then 'submitted'
    when 'Won' then 'won'
    when 'Lost' then 'lost'
    when 'NoBid' then 'no_bid'
    when 'Closed' then 'closed'
    else 'signal'
  end::rfps.opportunity_lifecycle,
  l.link,
  l.created_at,
  l.updated_at
from rfps.opportunities_license l
where not exists (
  select 1 from rfps.opportunity_alias a
  where a.track = 'license' and a.legacy_unique_id = l.unique_id
)
on conflict (public_id) do nothing;

-- ---------- opportunities from projects ----------
insert into rfps.opportunity (public_id, track, title, lifecycle, canonical_url, created_at, updated_at)
select
  'OPP-P-' || upper(substr(md5('project:' || p.unique_id), 1, 16)),
  'project'::rfps.track_kind,
  coalesce(p.title, ''),
  case p.status
    when 'Signal' then 'signal'
    when 'Reviewed' then 'reviewing'
    when 'Curated' then 'reviewing'
    when 'Pursuing' then 'pursuing'
    when 'Won' then 'won'
    when 'Lost' then 'lost'
    when 'Closed' then 'closed'
    else 'signal'
  end::rfps.opportunity_lifecycle,
  p.link,
  p.created_at,
  p.updated_at
from rfps.projects p
where not exists (
  select 1 from rfps.opportunity_alias a
  where a.track = 'project' and a.legacy_unique_id = p.unique_id
)
on conflict (public_id) do nothing;

-- ---------- aliases preserve the legacy unique_id ----------
insert into rfps.opportunity_alias (opportunity_id, track, legacy_unique_id, source_id, is_primary)
select o.id, 'license'::rfps.track_kind, l.unique_id, coalesce(nullif(l.source_id, ''), nullif(l.source, '')), true
from rfps.opportunities_license l
join rfps.opportunity o on o.public_id = 'OPP-L-' || upper(substr(md5('license:' || l.unique_id), 1, 16))
where not exists (
  select 1 from rfps.opportunity_alias a
  where a.track = 'license' and a.legacy_unique_id = l.unique_id
)
on conflict (track, legacy_unique_id) do nothing;

insert into rfps.opportunity_alias (opportunity_id, track, legacy_unique_id, source_id, is_primary)
select o.id, 'project'::rfps.track_kind, p.unique_id, coalesce(nullif(p.source_id, ''), nullif(p.source, '')), true
from rfps.projects p
join rfps.opportunity o on o.public_id = 'OPP-P-' || upper(substr(md5('project:' || p.unique_id), 1, 16))
where not exists (
  select 1 from rfps.opportunity_alias a
  where a.track = 'project' and a.legacy_unique_id = p.unique_id
)
on conflict (track, legacy_unique_id) do nothing;

-- ---------- one GJH path per legacy row, only when the opportunity has no live path yet ----------
insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, is_primary, owner_kind)
select
  'PTH-L-' || upper(substr(md5('license-path:' || l.unique_id), 1, 16)),
  o.id,
  'license'::rfps.track_kind,
  'Legacy license record',
  l.status::text,
  true,
  'gjh'::rfps.path_owner_kind
from rfps.opportunities_license l
join rfps.opportunity_alias a on a.track = 'license' and a.legacy_unique_id = l.unique_id
join rfps.opportunity o on o.id = a.opportunity_id
where not exists (
  select 1 from rfps.opportunity_path p
  where p.opportunity_id = o.id and p.deleted_at is null
)
on conflict (public_id) do nothing;

insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, is_primary, owner_kind)
select
  'PTH-P-' || upper(substr(md5('project-path:' || p.unique_id), 1, 16)),
  o.id,
  'project'::rfps.track_kind,
  'Legacy project record',
  coalesce(p.stage, p.status::text),
  true,
  'gjh'::rfps.path_owner_kind
from rfps.projects p
join rfps.opportunity_alias a on a.track = 'project' and a.legacy_unique_id = p.unique_id
join rfps.opportunity o on o.id = a.opportunity_id
where not exists (
  select 1 from rfps.opportunity_path p2
  where p2.opportunity_id = o.id and p2.deleted_at is null
)
on conflict (public_id) do nothing;

-- ---------- source identity and original alert date ----------
insert into rfps.opportunity_source (opportunity_id, path_id, source_id, external_id, url, is_primary, first_seen_at, last_seen_at)
select
  a.opportunity_id,
  p.id,
  coalesce(nullif(l.source_id, ''), nullif(l.source, ''), 'legacy'),
  l.unique_id,
  l.link,
  true,
  coalesce(l.first_seen, l.created_at),
  coalesce(l.last_checked, l.updated_at, l.created_at)
from rfps.opportunities_license l
join rfps.opportunity_alias a on a.track = 'license' and a.legacy_unique_id = l.unique_id
join lateral (
  select p.id from rfps.opportunity_path p
  where p.opportunity_id = a.opportunity_id and p.deleted_at is null
  order by p.is_primary desc, p.created_at asc limit 1
) p on true
where not exists (
  select 1 from rfps.opportunity_source s
  where s.opportunity_id = a.opportunity_id and s.external_id = l.unique_id
)
on conflict do nothing;

insert into rfps.opportunity_source (opportunity_id, path_id, source_id, external_id, url, is_primary, first_seen_at, last_seen_at)
select
  a.opportunity_id,
  p2.id,
  coalesce(nullif(p.source_id, ''), nullif(p.source, ''), 'legacy'),
  p.unique_id,
  p.link,
  true,
  coalesce(p.first_seen_date::timestamptz, p.created_at),
  coalesce(p.last_checked, p.updated_at, p.created_at)
from rfps.projects p
join rfps.opportunity_alias a on a.track = 'project' and a.legacy_unique_id = p.unique_id
join lateral (
  select p2.id from rfps.opportunity_path p2
  where p2.opportunity_id = a.opportunity_id and p2.deleted_at is null
  order by p2.is_primary desc, p2.created_at asc limit 1
) p2 on true
where not exists (
  select 1 from rfps.opportunity_source s
  where s.opportunity_id = a.opportunity_id and s.external_id = p.unique_id
)
on conflict do nothing;

-- ---------- legacy due date becomes an unverified, uncited official deadline ----------
insert into rfps.milestone (opportunity_id, path_id, kind, occurs_on, source_id, source_url, citation, verification, created_by)
select
  a.opportunity_id,
  p.id,
  'response_due'::rfps.milestone_kind,
  l.due_date,
  coalesce(nullif(l.source_id, ''), nullif(l.source, ''), 'legacy'),
  l.link,
  null,
  'unverified'::rfps.verification_status,
  'backfill'
from rfps.opportunities_license l
join rfps.opportunity_alias a on a.track = 'license' and a.legacy_unique_id = l.unique_id
join lateral (
  select p.id from rfps.opportunity_path p
  where p.opportunity_id = a.opportunity_id and p.deleted_at is null
  order by p.is_primary desc, p.created_at asc limit 1
) p on true
where l.due_date is not null
  and not exists (
    select 1 from rfps.milestone m
    where m.path_id = p.id and m.kind = 'response_due' and m.superseded_by_id is null
  );

insert into rfps.milestone (opportunity_id, path_id, kind, occurs_on, source_id, source_url, citation, verification, created_by)
select
  a.opportunity_id,
  p2.id,
  'response_due'::rfps.milestone_kind,
  p.due_date,
  coalesce(nullif(p.source_id, ''), nullif(p.source, ''), 'legacy'),
  p.link,
  null,
  'unverified'::rfps.verification_status,
  'backfill'
from rfps.projects p
join rfps.opportunity_alias a on a.track = 'project' and a.legacy_unique_id = p.unique_id
join lateral (
  select p2.id from rfps.opportunity_path p2
  where p2.opportunity_id = a.opportunity_id and p2.deleted_at is null
  order by p2.is_primary desc, p2.created_at asc limit 1
) p2 on true
where p.due_date is not null
  and not exists (
    select 1 from rfps.milestone m
    where m.path_id = p2.id and m.kind = 'response_due' and m.superseded_by_id is null
  );

-- ---------- legacy fit score is preserved as a non-current assessment, never as current approval ----------
insert into rfps.fit_assessment (opportunity_id, path_id, score, summary, is_current, created_by)
select
  a.opportunity_id,
  p.id,
  l.fit_score,
  'Legacy fit score; version review not re-run',
  false,
  'backfill'
from rfps.opportunities_license l
join rfps.opportunity_alias a on a.track = 'license' and a.legacy_unique_id = l.unique_id
join lateral (
  select p.id from rfps.opportunity_path p
  where p.opportunity_id = a.opportunity_id and p.deleted_at is null
  order by p.is_primary desc, p.created_at asc limit 1
) p on true
where l.fit_score is not null
  and not exists (
    select 1 from rfps.fit_assessment fa
    where fa.path_id = p.id and fa.created_by = 'backfill'
      and fa.summary = 'Legacy fit score; version review not re-run'
  );

insert into rfps.fit_assessment (opportunity_id, path_id, score, summary, is_current, created_by)
select
  a.opportunity_id,
  p2.id,
  p.fit_score,
  'Legacy fit score; version review not re-run',
  false,
  'backfill'
from rfps.projects p
join rfps.opportunity_alias a on a.track = 'project' and a.legacy_unique_id = p.unique_id
join lateral (
  select p2.id from rfps.opportunity_path p2
  where p2.opportunity_id = a.opportunity_id and p2.deleted_at is null
  order by p2.is_primary desc, p2.created_at asc limit 1
) p2 on true
where p.fit_score is not null
  and not exists (
    select 1 from rfps.fit_assessment fa
    where fa.path_id = p2.id and fa.created_by = 'backfill'
      and fa.summary = 'Legacy fit score; version review not re-run'
  );

-- ---------- legacy partner linkage becomes a not-started partner plan, not a new path ----------
insert into rfps.partner_plan (opportunity_id, path_id, partner_id, status, deal_reg_ref)
select
  a.opportunity_id,
  p.id,
  l.partner_id,
  'not_started'::rfps.partner_plan_status,
  l.partner_ref
from rfps.opportunities_license l
join rfps.opportunity_alias a on a.track = 'license' and a.legacy_unique_id = l.unique_id
join lateral (
  select p.id from rfps.opportunity_path p
  where p.opportunity_id = a.opportunity_id and p.deleted_at is null
  order by p.is_primary desc, p.created_at asc limit 1
) p on true
where l.partner_id is not null and length(btrim(l.partner_id)) > 0
  and not exists (
    select 1 from rfps.partner_plan pp where pp.path_id = p.id and pp.partner_id = l.partner_id
  );

insert into rfps.partner_plan (opportunity_id, path_id, partner_id, status, deal_reg_ref)
select
  a.opportunity_id,
  p2.id,
  p.partner_id,
  'not_started'::rfps.partner_plan_status,
  p.partner_ref
from rfps.projects p
join rfps.opportunity_alias a on a.track = 'project' and a.legacy_unique_id = p.unique_id
join lateral (
  select p2.id from rfps.opportunity_path p2
  where p2.opportunity_id = a.opportunity_id and p2.deleted_at is null
  order by p2.is_primary desc, p2.created_at asc limit 1
) p2 on true
where p.partner_id is not null and length(btrim(p.partner_id)) > 0
  and not exists (
    select 1 from rfps.partner_plan pp where pp.path_id = p2.id and pp.partner_id = p.partner_id
  );

-- ---------- legacy documents become immutable canonical versions, preserving the legacy id ----------
insert into rfps.document_asset (opportunity_id, path_id, asset_key, category, filename, label)
select distinct on (d.track, d.unique_id, d.category, d.filename)
  a.opportunity_id,
  p.id,
  'legacy:' || d.track::text || ':' || d.unique_id || ':' || d.category::text || ':' || d.filename,
  d.category,
  d.filename,
  d.filename
from rfps.documents d
join rfps.opportunity_alias a on a.track = d.track and a.legacy_unique_id = d.unique_id
join lateral (
  select p.id from rfps.opportunity_path p
  where p.opportunity_id = a.opportunity_id and p.deleted_at is null
  order by p.is_primary desc, p.created_at asc limit 1
) p on true
order by d.track, d.unique_id, d.category, d.filename
on conflict (asset_key) do nothing;

insert into rfps.document_version (asset_id, version, filename, mime, size_bytes, sha256, storage_provider,
  storage_path, source_url, source_id, source_message_id, fetched_at, created_by)
select
  a.id,
  d.version,
  d.filename,
  d.mime,
  d.size_bytes,
  d.sha256,
  d.storage_provider,
  d.storage_path,
  d.source_url,
  d.source_id,
  d.source_message_id,
  d.fetched_at,
  'backfill'
from rfps.documents d
join rfps.opportunity_alias al on al.track = d.track and al.legacy_unique_id = d.unique_id
join rfps.document_asset a on a.asset_key = 'legacy:' || d.track::text || ':' || d.unique_id || ':' || d.category::text || ':' || d.filename
where not exists (
  select 1 from rfps.document_version v where v.asset_id = a.id and v.version = d.version
)
on conflict do nothing;

insert into rfps.document_legacy_link (document_id, document_version_id)
select
  d.id,
  v.id
from rfps.documents d
join rfps.opportunity_alias al on al.track = d.track and al.legacy_unique_id = d.unique_id
join rfps.document_asset a on a.asset_key = 'legacy:' || d.track::text || ':' || d.unique_id || ':' || d.category::text || ':' || d.filename
join rfps.document_version v on v.asset_id = a.id and v.version = d.version
where not exists (
  select 1 from rfps.document_legacy_link l where l.document_id = d.id
)
on conflict (document_id) do nothing;

insert into rfps.document_link (document_version_id, opportunity_id, path_id, link_kind)
select
  l.document_version_id,
  a.opportunity_id,
  p.id,
  'opportunity'::rfps.document_link_kind
from rfps.document_legacy_link l
join rfps.document_version v on v.id = l.document_version_id
join rfps.document_asset da on da.id = v.asset_id
join rfps.opportunity_alias a on a.opportunity_id = da.opportunity_id and a.is_primary
join lateral (
  select p.id from rfps.opportunity_path p
  where p.opportunity_id = a.opportunity_id and p.deleted_at is null
  order by p.is_primary desc, p.created_at asc limit 1
) p on true
where not exists (
  select 1 from rfps.document_link dl
  where dl.document_version_id = l.document_version_id
    and dl.opportunity_id = a.opportunity_id
    and dl.path_id = p.id
    and dl.link_kind = 'opportunity'
);

-- ---------- one backfill audit event per opportunity ----------
insert into rfps.activity_event (opportunity_id, event_type, actor, summary, source)
select o.id, 'backfill', 'pipeline', 'Backfilled the legacy row into the opportunity workspace', '0009_opportunity_backfill.sql'
from rfps.opportunity o
where exists (select 1 from rfps.opportunity_alias a where a.opportunity_id = o.id)
  and not exists (
    select 1 from rfps.activity_event ae
    where ae.opportunity_id = o.id and ae.event_type = 'backfill'
  );

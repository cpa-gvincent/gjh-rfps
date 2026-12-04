-- 0008_opportunity_views.sql — read-only workspace, path, document, review and detail views.
-- ADDITIVE ONLY: views only; no base-table writes. Views are security_invoker so RLS on 0006/0007 tables still applies.

create or replace view rfps.v_opportunity_paths with (security_invoker = true) as
select
  p.opportunity_id,
  o.public_id as opportunity_public_id,
  o.title as opportunity_title,
  o.track,
  o.lifecycle,
  p.id as path_id,
  p.public_id as path_public_id,
  p.label as path_label,
  p.kind as path_kind,
  p.owner_kind,
  p.partner_id,
  p.stage,
  p.is_primary,
  d.occurs_on as official_deadline,
  d.occurs_at as official_deadline_at,
  d.source_id as deadline_source_id,
  d.source_url as deadline_source_url,
  d.citation as deadline_citation,
  d.verification as deadline_verification,
  (d.id is null) as deadline_missing,
  (d.id is not null and d.verification = 'unverified') as deadline_unverified,
  (d.id is not null and coalesce(length(btrim(d.citation)), 0) = 0) as deadline_uncited,
  (select count(*)::int from rfps.fit_gap g where g.path_id = p.id and g.status = 'open') as open_gap_count,
  (select count(*)::int from rfps.fit_gap g where g.path_id = p.id and g.status = 'open' and g.mandatory) as mandatory_open_gap_count,
  (select count(*)::int from rfps.blocker b where b.path_id = p.id and b.status = 'open') as open_blocker_count,
  exists (select 1 from rfps.staleness s where s.path_id = p.id and s.status = 'active') as has_active_stale,
  pp.partner_id as partner_plan_partner_id,
  pp.status as partner_plan_status,
  pp.deal_reg_ref as partner_deal_reg_ref,
  format('/opportunities/%s/paths/%s', o.public_id, p.public_id) as path_url,
  p.created_at,
  p.updated_at
from rfps.opportunity_path p
join rfps.opportunity o on o.id = p.opportunity_id
left join lateral (
  select m.*
  from rfps.milestone m
  where m.path_id = p.id and m.kind = 'response_due' and m.superseded_by_id is null
  order by m.occurs_on asc nulls last, m.occurs_at asc nulls last, m.created_at asc
  limit 1
) d on true
left join lateral (
  select pp.*
  from rfps.partner_plan pp
  where pp.path_id = p.id
  order by pp.updated_at desc, pp.created_at desc
  limit 1
) pp on true
where o.deleted_at is null and p.deleted_at is null;

create or replace view rfps.v_opportunity_workspace with (security_invoker = true) as
select
  o.id as opportunity_id,
  o.public_id,
  o.title,
  o.track,
  o.lifecycle,
  o.canonical_url,
  o.created_at,
  o.updated_at,
  p.path_id as primary_path_id,
  p.path_public_id as primary_path_public_id,
  p.path_label as primary_path_label,
  p.stage as primary_path_stage,
  p.owner_kind as primary_path_owner_kind,
  p.partner_id as primary_path_partner_id,
  (select count(*)::int from rfps.opportunity_path px where px.opportunity_id = o.id and px.deleted_at is null) as path_count,
  (select count(*)::int from rfps.opportunity_path px where px.opportunity_id = o.id and px.deleted_at is null and px.owner_kind <> 'gjh') as partner_path_count,
  d.occurs_on as official_deadline,
  d.occurs_at as official_deadline_at,
  d.source_id as deadline_source_id,
  d.source_url as deadline_source_url,
  d.citation as deadline_citation,
  d.verification as deadline_verification,
  (d.id is null) as deadline_missing,
  (d.id is not null and d.verification = 'unverified') as deadline_unverified,
  (d.id is not null and coalesce(length(btrim(d.citation)), 0) = 0) as deadline_uncited,
  a.first_seen_at as alerted_at,
  a.source_id as alert_source_id,
  a.url as alert_source_url,
  (a.first_seen_at is null) as alert_missing,
  (select count(*)::int from rfps.opportunity_source s
    where s.opportunity_id = o.id and s.deleted_at is null) as source_count,
  (select count(distinct dl.document_version_id)::int
    from rfps.document_link dl
    join rfps.document_version dv on dv.id = dl.document_version_id
    join rfps.document_asset da on da.id = dv.asset_id
    where dl.opportunity_id = o.id and da.deleted_at is null) as document_count,
  (select count(*)::int from rfps.fit_gap g where g.opportunity_id = o.id and g.status = 'open') as open_gap_count,
  (select count(*)::int from rfps.fit_gap g where g.opportunity_id = o.id and g.status = 'open' and g.mandatory) as mandatory_open_gap_count,
  (select count(*)::int from rfps.blocker b where b.opportunity_id = o.id and b.status = 'open') as open_blocker_count,
  (select count(*)::int from rfps.staleness s where s.opportunity_id = o.id and s.status = 'active') as active_stale_count,
  (select count(*)::int from rfps.partner_plan pp where pp.opportunity_id = o.id) as partner_plan_count,
  exists (
    select 1 from rfps.fit_assessment fa
    where fa.opportunity_id = o.id and fa.is_current
  ) as has_current_assessment,
  format('/opportunities/%s', o.public_id) as opportunity_url
from rfps.opportunity o
left join lateral (
  select pv.*
  from rfps.v_opportunity_paths pv
  where pv.opportunity_id = o.id
  order by pv.is_primary desc, pv.path_public_id asc
  limit 1
) p on true
left join lateral (
  select m.*
  from rfps.milestone m
  where m.opportunity_id = o.id and m.kind = 'response_due' and m.superseded_by_id is null
  order by m.occurs_on asc nulls last, m.occurs_at asc nulls last, m.created_at asc
  limit 1
) d on true
left join lateral (
  select s.*
  from rfps.opportunity_source s
  where s.opportunity_id = o.id and s.deleted_at is null
  order by s.first_seen_at asc
  limit 1
) a on true
where o.deleted_at is null;

create or replace view rfps.v_opportunity_documents with (security_invoker = true) as
select
  dl.opportunity_id,
  o.public_id as opportunity_public_id,
  dl.path_id,
  p.public_id as path_public_id,
  dl.milestone_id,
  dl.link_kind,
  da.id as asset_id,
  da.category,
  da.label,
  dv.id as document_version_id,
  dv.filename,
  dv.version,
  dv.mime,
  dv.size_bytes,
  dv.sha256,
  dv.storage_provider,
  dv.storage_path,
  dv.source_url,
  dv.source_id,
  dv.fetched_at,
  l.document_id as legacy_document_id
from rfps.document_link dl
join rfps.document_version dv on dv.id = dl.document_version_id
join rfps.document_asset da on da.id = dv.asset_id
join rfps.opportunity o on o.id = dl.opportunity_id
left join rfps.opportunity_path p on p.id = dl.path_id
left join rfps.document_legacy_link l on l.document_version_id = dv.id
where o.deleted_at is null and da.deleted_at is null and (p.id is null or p.deleted_at is null);

create or replace view rfps.v_document_index with (security_invoker = true) as
select * from rfps.v_opportunity_documents;

create or replace view rfps.v_review_queue with (security_invoker = true) as
select
  s.opportunity_id,
  o.public_id as opportunity_public_id,
  o.title as opportunity_title,
  s.path_id,
  p.path_public_id,
  p.path_label,
  'stale_subject'::text as reason,
  100 as priority,
  coalesce(s.reason, 'A reviewed source changed') as detail,
  null::text as owner,
  coalesce(p.path_url, format('/opportunities/%s', o.public_id)) as review_url,
  s.detected_at as created_at
from rfps.staleness s
join rfps.opportunity o on o.id = s.opportunity_id
left join rfps.v_opportunity_paths p on p.path_id = s.path_id
where s.status = 'active' and o.deleted_at is null
union all
select
  b.opportunity_id,
  o.public_id,
  o.title,
  b.path_id,
  p.path_public_id,
  p.path_label,
  'open_blocker'::text,
  90,
  b.title || coalesce(' — ' || b.detail, ''),
  b.owner,
  coalesce(p.path_url, format('/opportunities/%s', o.public_id)),
  b.created_at
from rfps.blocker b
join rfps.opportunity o on o.id = b.opportunity_id
left join rfps.v_opportunity_paths p on p.path_id = b.path_id
where b.status = 'open' and o.deleted_at is null
union all
select
  g.opportunity_id,
  o.public_id,
  o.title,
  g.path_id,
  p.path_public_id,
  p.path_label,
  'mandatory_gap'::text,
  85,
  g.label || coalesce(' — ' || g.detail, ''),
  g.owner,
  coalesce(p.path_url, format('/opportunities/%s', o.public_id)),
  g.created_at
from rfps.fit_gap g
join rfps.opportunity o on o.id = g.opportunity_id
left join rfps.v_opportunity_paths p on p.path_id = g.path_id
where g.status = 'open' and g.mandatory and o.deleted_at is null
union all
select
  p.opportunity_id,
  p.opportunity_public_id,
  p.opportunity_title,
  p.path_id,
  p.path_public_id,
  p.path_label,
  'missing_deadline'::text,
  80,
  'Official response deadline is missing'::text,
  null::text,
  p.path_url,
  p.created_at
from rfps.v_opportunity_paths p
where p.deadline_missing
union all
select
  p.opportunity_id,
  p.opportunity_public_id,
  p.opportunity_title,
  p.path_id,
  p.path_public_id,
  p.path_label,
  'unverified_deadline'::text,
  60,
  'Official response deadline is not cited or human-confirmed'::text,
  null::text,
  p.path_url,
  p.created_at
from rfps.v_opportunity_paths p
where p.deadline_unverified
union all
select
  p.opportunity_id,
  p.opportunity_public_id,
  p.opportunity_title,
  p.path_id,
  p.path_public_id,
  p.path_label,
  'uncited_deadline'::text,
  55,
  'Official response deadline has no source citation'::text,
  null::text,
  p.path_url,
  p.created_at
from rfps.v_opportunity_paths p
where p.deadline_uncited
union all
select
  w.opportunity_id,
  w.public_id,
  w.title,
  null::uuid,
  null::text,
  null::text,
  'missing_alert_date'::text,
  30,
  'First alert date is missing from the source record'::text,
  null::text,
  w.opportunity_url,
  w.created_at
from rfps.v_opportunity_workspace w
where w.alert_missing
union all
select
  p.opportunity_id,
  p.opportunity_public_id,
  p.opportunity_title,
  p.path_id,
  p.path_public_id,
  p.path_label,
  'missing_assessment'::text,
  20,
  'No current fit assessment is linked to this path'::text,
  null::text,
  p.path_url,
  p.created_at
from rfps.v_opportunity_paths p
where not exists (
  select 1 from rfps.fit_assessment fa
  where fa.path_id = p.path_id and fa.is_current
);

create or replace view rfps.v_approval_queue with (security_invoker = true) as
select w.*
from rfps.v_opportunity_workspace w
where not w.deadline_missing
  and w.deadline_verification <> 'unverified'
  and w.active_stale_count = 0
  and w.open_blocker_count = 0
  and w.mandatory_open_gap_count = 0
  and w.has_current_assessment
  and not exists (
    select 1 from rfps.v_opportunity_paths p
    where p.opportunity_id = w.opportunity_id
      and (
        p.deadline_missing
        or p.deadline_unverified
        or p.deadline_uncited
        or p.open_blocker_count > 0
        or p.mandatory_open_gap_count > 0
        or p.has_active_stale
        or not exists (
          select 1 from rfps.fit_assessment fa
          where fa.path_id = p.path_id and fa.is_current
        )
      )
  );

create or replace view rfps.v_opportunity_detail with (security_invoker = true) as
select
  w.opportunity_id,
  w.public_id,
  jsonb_build_object(
    'opportunity', to_jsonb(w) - 'opportunity_id',
    'paths', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.is_primary desc, p.path_public_id)
      from rfps.v_opportunity_paths p where p.opportunity_id = w.opportunity_id
    ), '[]'::jsonb),
    'milestones', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.occurs_on asc nulls last, m.occurs_at asc nulls last)
      from rfps.milestone m
      where m.opportunity_id = w.opportunity_id and m.superseded_by_id is null
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.category, d.filename, d.version desc)
      from rfps.v_opportunity_documents d where d.opportunity_id = w.opportunity_id
    ), '[]'::jsonb),
    'gaps', coalesce((
      select jsonb_agg(to_jsonb(g) order by g.mandatory desc, g.severity, g.created_at)
      from rfps.fit_gap g where g.opportunity_id = w.opportunity_id
    ), '[]'::jsonb),
    'partner_plans', coalesce((
      select jsonb_agg(to_jsonb(pp) order by pp.partner_id)
      from rfps.partner_plan pp where pp.opportunity_id = w.opportunity_id
    ), '[]'::jsonb),
    'blockers', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.status, b.created_at)
      from rfps.blocker b where b.opportunity_id = w.opportunity_id
    ), '[]'::jsonb),
    'stale', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.detected_at desc)
      from rfps.staleness s where s.opportunity_id = w.opportunity_id and s.status = 'active'
    ), '[]'::jsonb),
    'evidence', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.captured_at desc)
      from rfps.evidence e where e.opportunity_id = w.opportunity_id
    ), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(to_jsonb(src) order by src.first_seen_at)
      from rfps.opportunity_source src where src.opportunity_id = w.opportunity_id and src.deleted_at is null
    ), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.created_at desc)
      from (
        select * from rfps.activity_event ae
        where ae.opportunity_id = w.opportunity_id
        order by ae.created_at desc
        limit 50
      ) a
    ), '[]'::jsonb)
  ) as detail
from rfps.v_opportunity_workspace w;

grant select on rfps.v_opportunity_paths, rfps.v_opportunity_workspace, rfps.v_opportunity_documents,
  rfps.v_document_index, rfps.v_review_queue, rfps.v_approval_queue, rfps.v_opportunity_detail
  to authenticated, service_role;

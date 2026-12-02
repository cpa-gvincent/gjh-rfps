-- 0002_rfp_compat.sql — compatibility with the pre-existing public."RFP" table in project gjhtest.
-- public."RFP" (id bigint identity PK, title, description, link, type, "from", duedate date, industry, bid_no) is NOT dropped or altered.
-- Two additive pieces:
--   1) rfps.v_rfp_compat  — read view with exactly the RFP column shape, fed from rfps.* (for clients that want the old shape).
--   2) rfps.sync_public_rfp() — OPT-IN copy of open pipeline rows into public."RFP" so existing RFP clients keep working.
--      Matches on bid_no = unique_id (RFP has no unique constraint we may add), only updates/inserts rows whose bid_no exists in rfps,
--      never deletes, never touches other RFP rows. Not scheduled by this migration; call it from n8n after ingest, or enable the
--      statement trigger at the bottom once George confirms RFP clients should receive pipeline rows.

create view rfps.v_rfp_compat with (security_invoker = true) as
  select null::bigint as id, l.title, concat_ws(' | ', l.agency, l.notes) as description, coalesce(l.link, '') as link,
         'license'::text as type, l.source as "from", l.due_date as duedate, coalesce(l.naics_keywords, '') as industry, l.unique_id as bid_no
    from rfps.opportunities_license l where l.status not in ('Won', 'Lost', 'NoBid', 'Closed')
  union all
  select null::bigint, p.title, concat_ws(' | ', p.customer, p.notes), coalesce(p.link, ''),
         'project:' || coalesce(p.engagement_type, ''), p.source, p.due_date, coalesce(p.partner_id, ''), p.unique_id
    from rfps.projects p where p.status not in ('Won', 'Lost', 'Closed');
revoke all on rfps.v_rfp_compat from anon;
grant select on rfps.v_rfp_compat to authenticated;

create or replace function rfps.sync_public_rfp() returns jsonb
language plpgsql security definer set search_path = rfps, pg_temp as $$
declare n_upd int; n_ins int;
begin
  update public."RFP" r set title = v.title, description = v.description, link = v.link, type = v.type, "from" = v."from",
         duedate = v.duedate, industry = v.industry
    from rfps.v_rfp_compat v
   where r.bid_no = v.bid_no
     and (r.title, r.description, r.link, r.type, r."from", r.duedate, r.industry) is distinct from (v.title, v.description, v.link, v.type, v."from", v.duedate, v.industry);
  get diagnostics n_upd = row_count;
  insert into public."RFP" (title, description, link, type, "from", duedate, industry, bid_no)
  select v.title, v.description, v.link, v.type, v."from", v.duedate, v.industry, v.bid_no
    from rfps.v_rfp_compat v
   where not exists (select 1 from public."RFP" r where r.bid_no = v.bid_no);
  get diagnostics n_ins = row_count;
  return jsonb_build_object('updated', n_upd, 'inserted', n_ins);
end $$;
revoke all on function rfps.sync_public_rfp() from public, anon, authenticated;
grant execute on function rfps.sync_public_rfp() to service_role;

-- OPT-IN (leave commented until approved): keep public."RFP" in step after every ingest.
-- create or replace function rfps.trg_sync_public_rfp() returns trigger language plpgsql security definer set search_path = rfps, pg_temp
--   as $$ begin perform rfps.sync_public_rfp(); return null; end $$;
-- create trigger license_to_public_rfp after insert or update on rfps.opportunities_license for each statement execute function rfps.trg_sync_public_rfp();
-- create trigger projects_to_public_rfp after insert or update on rfps.projects for each statement execute function rfps.trg_sync_public_rfp();

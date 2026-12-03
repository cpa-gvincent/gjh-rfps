-- 0004_source_sites.sql — website sources with health/URL/fingerprint tracking on rfps.sources (additive; our own schema only).
-- Rows come from scripts/import-site-sheets.mjs (spreadsheet -> sources/sites/*.json -> apply_04_sources.sql) and are re-checked daily
-- by scripts/run-delta.mjs. credential_ref stores only a NAME (vault:/gh:/n8n:/env:), never a secret.

alter table rfps.sources add column if not exists url                  text;
alter table rfps.sources add column if not exists platform             text;
alter table rfps.sources add column if not exists owner                text;
alter table rfps.sources add column if not exists state                text;
alter table rfps.sources add column if not exists level                text;
alter table rfps.sources add column if not exists access               text;
alter table rfps.sources add column if not exists registration_required boolean;
alter table rfps.sources add column if not exists registration_url     text;
alter table rfps.sources add column if not exists credential_ref       text;
alter table rfps.sources add column if not exists health               text;
alter table rfps.sources add column if not exists health_reason        text;
alter table rfps.sources add column if not exists http_status          int;
alter table rfps.sources add column if not exists final_url            text;
alter table rfps.sources add column if not exists last_checked         timestamptz;
alter table rfps.sources add column if not exists health_changed_at    timestamptz;
alter table rfps.sources add column if not exists fingerprint          text;
alter table rfps.sources add column if not exists fingerprint_changed_at timestamptz;
alter table rfps.sources add column if not exists consecutive_failures int not null default 0;
alter table rfps.sources add column if not exists terms_automation     text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sources_health_chk') then
    alter table rfps.sources add constraint sources_health_chk check (health is null or health in ('working', 'redirected', 'broken', 'needs_browser_check', 'robots_disallowed'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sources_credential_ref_chk') then
    alter table rfps.sources add constraint sources_credential_ref_chk check (credential_ref is null or credential_ref ~ '^(n8n|vault|gh|env):[A-Za-z0-9 _.@:/()-]{1,100}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sources_access_chk') then
    alter table rfps.sources add constraint sources_access_chk check (access is null or access in ('public', 'registration_recommended', 'login_required'));
  end if;
end $$;
create index if not exists sources_health on rfps.sources (health) where type = 'scrape';
create index if not exists sources_state on rfps.sources (state) where type = 'scrape';

-- Upsert of imported websites. p_sites: [{id,name,url,platform,owner,state,level,access,registration_required,registration_url,credential_ref,
-- enabled,health,health_reason,http_status,final_url,checked_at,fingerprint,terms_automation,config}]. Rows already enabled by a human are never
-- re-created; a site that is not working is updated only if it already exists (never inserted).
create or replace function rfps.upsert_sites(p_sites jsonb)
returns jsonb language plpgsql security definer set search_path = rfps, pg_temp as $$
declare ins int := 0; upd int := 0; r jsonb; existed boolean;
begin
  for r in select * from jsonb_array_elements(p_sites) loop
    select exists (select 1 from rfps.sources where id = r->>'id') into existed;
    if not existed and (r->>'health') not in ('working', 'redirected', 'needs_browser_check', 'robots_disallowed') then continue; end if;
    insert into rfps.sources as t (id, name, type, track, enabled, priority, config, url, platform, owner, state, level, access, registration_required, registration_url,
      credential_ref, health, health_reason, http_status, final_url, last_checked, health_changed_at, fingerprint, fingerprint_changed_at, terms_automation)
    values (r->>'id', coalesce(r->>'name', r->>'id'), 'scrape', 'license', coalesce((r->>'enabled')::boolean, false), 3, coalesce(r->'config', '{}'), r->>'url', r->>'platform',
      r->>'owner', r->>'state', r->>'level', r->>'access', (r->>'registration_required')::boolean, r->>'registration_url', nullif(r->>'credential_ref', ''), r->>'health',
      r->>'health_reason', (r->>'http_status')::int, r->>'final_url', (r->>'checked_at')::timestamptz, now(), r->>'fingerprint', case when r->>'fingerprint' is not null then now() end,
      r->>'terms_automation')
    on conflict (id) do update set
      name = excluded.name, config = excluded.config, platform = excluded.platform, owner = excluded.owner, state = excluded.state, level = excluded.level, access = excluded.access,
      registration_required = excluded.registration_required, registration_url = excluded.registration_url, credential_ref = excluded.credential_ref,
      terms_automation = excluded.terms_automation, enabled = excluded.enabled, url = excluded.url, final_url = excluded.final_url, http_status = excluded.http_status,
      health_reason = excluded.health_reason, last_checked = excluded.last_checked,
      health_changed_at = case when t.health is distinct from excluded.health then now() else t.health_changed_at end,
      health = excluded.health,
      fingerprint_changed_at = case when t.fingerprint is distinct from excluded.fingerprint and excluded.fingerprint is not null then now() else t.fingerprint_changed_at end,
      fingerprint = coalesce(excluded.fingerprint, t.fingerprint), updated_at = now();
    if existed then upd := upd + 1; else ins := ins + 1; end if;
  end loop;
  return jsonb_build_object('inserted', ins, 'updated', upd);
end $$;

-- Daily health/fingerprint results. p_checks: [{id, health, reason, http_status, final_url, checked_at, fingerprint, url?}], p_changes: [{id, field, old_value, new_value}]
-- (field in 'source.url' | 'source.health'). Writes change_log rows as unique_id 'SRC:<id>' (track license) so URL/status changes are auditable.
create or replace function rfps.record_source_health(p_run_id uuid, p_checks jsonb, p_changes jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = rfps, pg_temp as $$
declare n int := 0; c int := 0;
begin
  if p_run_id is not null then insert into rfps.runs (id, workflow) values (p_run_id, 'record_source_health') on conflict (id) do nothing; end if;
  update rfps.sources s set
    health_changed_at = case when s.health is distinct from x.health then now() else s.health_changed_at end,
    health = x.health, health_reason = x.reason, http_status = x.http_status, final_url = coalesce(x.final_url, s.final_url), last_checked = coalesce(x.checked_at, now()),
    url = case when x.health = 'redirected' and x.final_url is not null then x.final_url else s.url end,
    consecutive_failures = case when x.health in ('broken') then s.consecutive_failures + 1 else 0 end,
    fingerprint_changed_at = case when x.fingerprint is not null and s.fingerprint is distinct from x.fingerprint then now() else s.fingerprint_changed_at end,
    fingerprint = coalesce(x.fingerprint, s.fingerprint), updated_at = now()
  from jsonb_to_recordset(p_checks) as x(id text, health text, reason text, http_status int, final_url text, checked_at timestamptz, fingerprint text)
  where s.id = x.id;
  get diagnostics n = row_count;
  insert into rfps.change_log (track, unique_id, field, old_value, new_value, source, actor, run_id)
  select 'license', 'SRC:' || ch.id, ch.field, ch.old_value, ch.new_value, 'site-monitor', 'pipeline', p_run_id
  from jsonb_to_recordset(p_changes) as ch(id text, field text, old_value text, new_value text);
  get diagnostics c = row_count;
  return jsonb_build_object('checked', n, 'changes', c);
end $$;
revoke all on function rfps.upsert_sites(jsonb) from public;
revoke all on function rfps.record_source_health(uuid, jsonb, jsonb) from public;
grant execute on function rfps.upsert_sites(jsonb) to service_role;
grant execute on function rfps.record_source_health(uuid, jsonb, jsonb) to service_role;

create or replace view rfps.v_source_health with (security_invoker = true) as
select id, name, platform, owner, state, level, access, registration_required, registration_url, credential_ref, url, final_url, enabled, health, health_reason, http_status,
       last_checked, health_changed_at, fingerprint_changed_at, consecutive_failures, terms_automation
from rfps.sources where type = 'scrape';
grant select on rfps.v_source_health to authenticated;

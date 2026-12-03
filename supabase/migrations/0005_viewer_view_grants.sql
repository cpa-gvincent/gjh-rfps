-- 0005: grant read views to service_role so the Pages Function can SELECT them.
-- Additive only. Tables already have GRANT ALL to service_role (0001 / 0003).

grant select on
  rfps.v_licenses_open,
  rfps.v_projects_open,
  rfps.v_pipeline_6mo
  to service_role;

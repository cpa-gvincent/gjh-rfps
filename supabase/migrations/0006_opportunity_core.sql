create type rfps.opportunity_lifecycle as enum ('signal', 'reviewing', 'pursuing', 'submitted', 'won', 'lost', 'no_bid', 'closed');

create table rfps.opportunity (
  id              uuid primary key default gen_random_uuid(),
  public_id       text not null default ('OPP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))),
  track           rfps.track_kind not null,
  title           text not null default '',
  lifecycle       rfps.opportunity_lifecycle not null default 'signal',
  canonical_url   text,
  merged_into_id  uuid references rfps.opportunity (id) on delete restrict,
  deleted_at      timestamptz,
  deleted_reason  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint opportunity_public_id_key unique (public_id),
  constraint opportunity_public_id_chk check (public_id ~ '^OPP(-[LP])?-[A-Z0-9]{6,}$'),
  constraint opportunity_delete_chk check (
    (deleted_at is null and deleted_reason is null)
    or (deleted_at is not null and coalesce(length(btrim(deleted_reason)), 0) > 0)
  ),
  constraint opportunity_merge_chk check (merged_into_id is null or merged_into_id <> id)
);
create index opportunity_track_lifecycle on rfps.opportunity (track, lifecycle) where deleted_at is null;
create index opportunity_merged_into on rfps.opportunity (merged_into_id) where merged_into_id is not null;
create trigger opportunity_touch before update on rfps.opportunity for each row execute function rfps.touch_updated_at();

create table rfps.opportunity_alias (
  id               uuid primary key default gen_random_uuid(),
  opportunity_id   uuid not null references rfps.opportunity (id) on delete restrict,
  track            rfps.track_kind not null,
  legacy_unique_id text not null,
  source_id        text,
  is_primary       boolean not null default false,
  created_at       timestamptz not null default now(),
  constraint opportunity_alias_legacy_key unique (track, legacy_unique_id),
  constraint opportunity_alias_legacy_chk check (length(btrim(legacy_unique_id)) between 1 and 120)
);
create unique index opportunity_alias_primary on rfps.opportunity_alias (opportunity_id) where is_primary;
create index opportunity_alias_opportunity on rfps.opportunity_alias (opportunity_id);

create table rfps.opportunity_path (
  id             uuid primary key default gen_random_uuid(),
  public_id      text not null default ('PTH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))),
  opportunity_id uuid not null references rfps.opportunity (id) on delete restrict,
  kind           rfps.track_kind not null,
  label          text not null default '',
  stage          text not null default 'identified',
  is_primary     boolean not null default false,
  deleted_at     timestamptz,
  deleted_reason text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint opportunity_path_public_id_key unique (public_id),
  constraint opportunity_path_id_opportunity_key unique (id, opportunity_id),
  constraint opportunity_path_public_id_chk check (public_id ~ '^PTH(-[LP])?-[A-Z0-9]{6,}$'),
  constraint opportunity_path_stage_chk check (length(btrim(stage)) between 1 and 60),
  constraint opportunity_path_delete_chk check (
    (deleted_at is null and deleted_reason is null)
    or (deleted_at is not null and coalesce(length(btrim(deleted_reason)), 0) > 0)
  )
);
create unique index opportunity_path_primary on rfps.opportunity_path (opportunity_id) where is_primary and deleted_at is null;
create index opportunity_path_opportunity on rfps.opportunity_path (opportunity_id, kind) where deleted_at is null;
create trigger opportunity_path_touch before update on rfps.opportunity_path for each row execute function rfps.touch_updated_at();

create table rfps.opportunity_source (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references rfps.opportunity (id) on delete restrict,
  path_id        uuid,
  source_id      text,
  external_id    text,
  url            text,
  is_primary     boolean not null default false,
  first_seen_at  timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  deleted_at     timestamptz,
  deleted_reason text,
  constraint opportunity_source_path_fk foreign key (path_id, opportunity_id)
    references rfps.opportunity_path (id, opportunity_id) on delete restrict,
  constraint opportunity_source_identity_chk check (
    source_id is not null or external_id is not null or url is not null
  ),
  constraint opportunity_source_delete_chk check (
    (deleted_at is null and deleted_reason is null)
    or (deleted_at is not null and coalesce(length(btrim(deleted_reason)), 0) > 0)
  )
);
create unique index opportunity_source_external_key on rfps.opportunity_source (source_id, external_id)
  where source_id is not null and external_id is not null;
create unique index opportunity_source_primary on rfps.opportunity_source (opportunity_id)
  where is_primary and deleted_at is null;
create index opportunity_source_opportunity on rfps.opportunity_source (opportunity_id) where deleted_at is null;
create index opportunity_source_path on rfps.opportunity_source (path_id) where path_id is not null;

create or replace function rfps.reject_public_id_change() returns trigger
language plpgsql set search_path = rfps, pg_temp as $$
begin
  if new.public_id is distinct from old.public_id then
    raise exception 'public_id is immutable' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger opportunity_public_id_immutable before update of public_id on rfps.opportunity for each row execute function rfps.reject_public_id_change();
create trigger opportunity_path_public_id_immutable before update of public_id on rfps.opportunity_path for each row execute function rfps.reject_public_id_change();

alter table rfps.opportunity        enable row level security;
alter table rfps.opportunity_alias  enable row level security;
alter table rfps.opportunity_path   enable row level security;
alter table rfps.opportunity_source enable row level security;

create policy read_opportunity on rfps.opportunity for select to authenticated
  using (rfps.is_app_user() and deleted_at is null);
create policy read_opportunity_alias on rfps.opportunity_alias for select to authenticated
  using (
    rfps.is_app_user()
    and exists (
      select 1 from rfps.opportunity o
      where o.id = opportunity_id and o.deleted_at is null
    )
  );
create policy read_opportunity_path on rfps.opportunity_path for select to authenticated
  using (
    rfps.is_app_user()
    and deleted_at is null
    and exists (
      select 1 from rfps.opportunity o
      where o.id = opportunity_id and o.deleted_at is null
    )
  );
create policy read_opportunity_source on rfps.opportunity_source for select to authenticated
  using (
    rfps.is_app_user()
    and deleted_at is null
    and exists (
      select 1 from rfps.opportunity o
      where o.id = opportunity_id and o.deleted_at is null
    )
    and (
      path_id is null
      or exists (
        select 1 from rfps.opportunity_path p
        where p.id = path_id and p.deleted_at is null
      )
    )
  );

revoke all on rfps.opportunity, rfps.opportunity_alias, rfps.opportunity_path, rfps.opportunity_source from public, anon, authenticated;
grant select on rfps.opportunity, rfps.opportunity_alias, rfps.opportunity_path, rfps.opportunity_source to authenticated;
grant all on rfps.opportunity, rfps.opportunity_alias, rfps.opportunity_path, rfps.opportunity_source to service_role;

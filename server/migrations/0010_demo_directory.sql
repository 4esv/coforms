-- Issue #291, ID-7, ADR 0016: the demo directory. It holds what Keycloak holds
-- in a normal installation: people, groups and memberships. It is not domain
-- state and not a projection of the log, so a rebuild never touches it (I4).

create table if not exists demo_people (
  id text primary key,
  email text not null,
  display_name text not null,
  title text,
  manager_id text,
  disabled boolean not null default false,
  position bigint generated always as identity
);
create unique index if not exists demo_people_email_idx on demo_people (lower(email));

create table if not exists demo_groups (
  id text primary key,
  name text not null unique,
  position bigint generated always as identity
);

create table if not exists demo_memberships (
  group_id text not null references demo_groups (id) on delete cascade,
  person_id text not null references demo_people (id) on delete cascade,
  primary key (group_id, person_id)
);
create index if not exists demo_memberships_person_idx on demo_memberships (person_id);

-- The one identity provider this store belongs to. The first start records it
-- and a start with another provider is refused (ID-7).
create table if not exists store_identity (
  one boolean primary key default true check (one),
  provider text not null check (provider in ('keycloak', 'demo'))
);

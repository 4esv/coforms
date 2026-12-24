-- DF-3, I4, I14, S03, ADR 0022: the working copies of a draft. A save of the
-- builder is a row here and not an event: the newest one of a flow is `pending`
-- until its author stops for a minute, another person saves, or somebody runs
-- or publishes the draft. Then the log gets it as one attributed change. The
-- few copies before it are the base of a merge. A rebuild keeps this table.

create table if not exists flow_saves (
  id bigint generated always as identity primary key,
  slug text not null,
  draft_hash text not null,
  definition jsonb not null,
  operation_id text not null,
  actor text not null,
  at bigint not null,
  pending boolean not null
);

create index if not exists flow_saves_slug on flow_saves (slug, id);
create unique index if not exists flow_saves_pending on flow_saves (slug) where pending;

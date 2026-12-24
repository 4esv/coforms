-- VT-8, A4, ADR 0019: how far each person has read the conversation of a
-- submission. It is a personal mark, not an event: it changes nothing for
-- anybody else, the log does not hold it, and a rebuild keeps it. A row is
-- written only when a person sees a comment that is new to them.

create table if not exists comment_reads (
  principal text not null,
  instance_id text not null,
  seq bigint not null,
  primary key (principal, instance_id)
);

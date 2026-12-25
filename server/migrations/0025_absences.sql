-- #318, AS-8, SE-5, I2, I4, ADR 0038: the absences, one row for each, folded from
-- config.absence.changed@1. Nobody asks this table who may act: the engine reads
-- that from the log and the clock. The rows are the durable jobs of the two ends
-- of a period. `start_seq` is the change that named the stand-in of now, so a new
-- stand-in gets a message of their own. A worker sets `started_at` and `over_at`
-- in the transaction that records the event of each end.

create table if not exists absences (
  id text primary key,
  person text not null,
  stand_in text not null,
  starts_at bigint not null,
  ends_at bigint not null,
  start_seq bigint not null,
  started_at bigint,
  over_at bigint,
  seq bigint not null
);

create index if not exists absences_open on absences (starts_at) where over_at is null;

-- VT-7, I4, ADR 0026: the number that people say for a request, `REQ-<number>`.
-- It counts the starts on the log. The table is derived state: a rebuild
-- truncates it and folds `instance.started@1` in log order into the same rows.
-- It stands beside `instances`, because a cleared demo takes its instances away
-- and a number is never given twice.

create table if not exists request_numbers (
  instance_id text primary key,
  number integer not null unique,
  seq bigint not null
);

insert into request_numbers (instance_id, number, seq)
select id, 1000 + row_number() over (order by seq), seq
from (
  select payload->>'instanceId' as id, min(seq) as seq
  from events
  where type = 'instance.started@1' and payload->>'instanceId' is not null
  group by 1
) starts
on conflict do nothing;

-- The request index of the server asks for what changed since its last read.
create index if not exists instances_seq_idx on instances (seq);
create index if not exists tasks_seq_idx on tasks (seq);

-- I14, I4: the time at which the server took an operation that a client sent,
-- beside the time that the client gave it. An edit made offline keeps its own
-- time, and a decision cannot be dated back without a trace. It is null for an
-- event that the server made itself and for every event before this column.

alter table events add column if not exists received_at bigint;

-- Issue #292, VT-7: the board reads the events of many instances at once, for
-- when each one entered its step and how long each stay took. The log names an
-- instance only inside its payload, so the read needs an index on that key.

create index if not exists events_instance_idx on events ((payload->>'instanceId'), seq)
  where payload->>'instanceId' is not null;

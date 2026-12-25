-- AG-1, AG-2, I4, I14, ADR 0035: agents. `via` is the id of the agent through
-- which the actor of an event made it, and belongs to the event.
--
-- The agents themselves are a fold of the log. `agent_keys` holds what the log
-- never does: the hash of the secret of each key, and when the key was last
-- used. It is no derived state, so a rebuild keeps it.

alter table events add column if not exists via text;

create table if not exists agent_keys (
  agent text primary key,
  secret_hash text not null,
  last_used_at bigint
);

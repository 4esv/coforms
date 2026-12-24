-- Issue #293, S17, AS-7, ADR 0017: the open round of a group step. The column
-- holds who must decide, who has not, how many approvals the step needs and how
-- many it has; it is null for a step that its first claimant completes. It is
-- derived state: a rebuild folds it from the log (I4). The inbox shows the task
-- to each person in `pending`.
alter table tasks add column if not exists completion jsonb;

create index if not exists tasks_pending_idx on tasks using gin ((completion -> 'pending'))
  where completion is not null;

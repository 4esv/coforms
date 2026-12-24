-- S18, WF-2, VT-7, ADR 0018: the result of the outcome that ended an instance,
-- for example `rejected`. It is null while the instance runs and when it
-- completed its last step. It is derived state: a rebuild folds it from the
-- log (I4).
alter table instances add column if not exists result text;

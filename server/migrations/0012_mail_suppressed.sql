-- Issue #295, DE-4, SE-1: a message that a demo history recorded is never
-- sent. `suppressed` says so: the worker claims only `queued` and `failed`
-- rows, and a rebuild restores the status by id as it restores the others.

alter table outbox drop constraint if exists outbox_status_check;
alter table outbox add constraint outbox_status_check
  check (status in ('queued', 'sending', 'sent', 'failed', 'suppressed'));

-- FM-1, D5, I4, ADR 0031: the files of the requests. A row of `files` says what
-- a file is, and the value of its field on the log says the same. The content
-- lies beside the log in `file_contents`, one row for each file, and goes when
-- the file is redacted or was never sent. A rebuild keeps both.

create table if not exists files (
  id text primary key,
  instance_id text not null,
  field text not null,
  name text not null,
  type text not null,
  size bigint not null,
  sha256 text not null,
  uploaded_by text,
  uploaded_at bigint not null
);

create index if not exists files_instance on files (instance_id);
create index if not exists files_uploaded_at on files (uploaded_at);

create table if not exists file_contents (
  id text primary key,
  bytes bytea not null
);

-- A content of a file is compressed already or small.
alter table file_contents alter column bytes set storage external;

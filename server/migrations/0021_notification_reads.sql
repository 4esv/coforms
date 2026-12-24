-- VT-11, A4, ADR 0027: which notifications a person has read. A notification
-- itself is a read of the log. These are personal marks as `comment_reads` is:
-- they change nothing for anybody else, the log does not hold them, and a
-- rebuild keeps them.
--
-- `notification_marks` holds a position of the log: everything up to it is read.
-- The row of `*` is for everybody. An upgrade writes it, so a history that
-- people already know does not arrive as news.

create table if not exists notification_marks (
  principal text primary key,
  seq bigint not null
);

create table if not exists notification_reads (
  principal text not null,
  id text not null,
  primary key (principal, id)
);

insert into notification_marks (principal, seq)
select '*', max(seq) from events having max(seq) is not null
on conflict do nothing;

# 0022: The builder saves a draft beside the log

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | DF-3, DF-4, DR-5, S03, RT-1, A1, D3, I1, I4, I5, I9, I14, I15, ADR 0004, ADR 0010, ADR 0013 |

## Context

The builder saves 0.6 s after the last key. Each save appended a `config.definition.changed@1` with the whole draft, 4 to 6 KB. An hour of steady editing by one person added 5 to 10 MB to a log that is never cut and that the server reads whole. The activity page showed each pause of a typist as a change of the form.

The log must still say who made which draft, before anybody runs or publishes it (I14). Two people edit at the same time, and a save must reach the other in a moment (S03).

## Decision

A save of the builder names itself (`autosave: true` on `PUT /flows/{slug}/draft`). The server keeps it in `flow_saves` as the operation that the log will get: its id, its author, its time and the canonical definition. The next save of the same person replaces it. In the same transaction the draft that everybody reads becomes the saved one. A crash loses nothing that was saved.

The waiting save goes on the log, once and under its author:

- when another person writes, before their save;
- after a minute without a save (the worker);
- before a dry run of the draft, before a publication, and before a backup.

`appendOperationIn` puts it there before any other change or publication of the same flow, so no path can pass it by.

**Any other write is one change on the log at once**, as before: the CLI, the API and a new form. `autosave` is absent in them.

**Two people.** A write names the hash of the draft it is based on. The transaction checks that the draft still has the hash the server decided on, because a save moves no log position. The table keeps the newest 20 copies of each draft as bases for the three-way merge. For an older base the server answers 409, and the builder merges with the copy it holds, as it does after a day without a connection.

**The others hear at once.** A save notifies its own channel, `coforms_draft`. Every process passes it on as the change notification that an append sends. A page on the polling fallback reads the draft with each poll. `savedBy` on the draft names the author until the log does.

## Alternatives

- **Save less often.** Rejected. It makes the co-editor wait, and the log still grows with the time a form is open.
- **Store differences on the log.** Rejected. A rebuild, a merge and a reader of the log would need every one before it, and I9 asks for one canonical text.
- **Compact the log later.** Rejected. It breaks I4.
- **Keep the working draft in memory.** Rejected. A restart would lose it, and two processes could not share it.

## Consequences

- The log holds what a person did in one sitting, not each pause. The states between are gone. Undo in the builder never used them.
- Two people who type in turns still leave one change for each turn, because each belongs to its author (I14).
- The time of the change is the time of the last save. Its place in the log is where it settled, up to a minute later, or later when no worker runs.
- `flow_saves` is not derived from the log. A rebuild keeps it and lays the waiting save over the draft. `pg_dump` carries it, and a CoForms backup settles it first.
- A client that saves often and does not send `autosave` still fills the log.

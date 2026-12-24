# 0031: A file is an answer on the log and a content beside it

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | FM-1, FM-3, FM-4, FM-8, D5, I2, I4, I6, I8, DE-4, DE-5, ADR 0013, ADR 0014, ADR 0020 |

## Context

A `file` field kept the name of a file and nothing else. The person who approves a purchase could read that there was a quotation and could not open it.

## Decision

**The log says what the file is.** The value of the field is `{ id, name, size, type, sha256 }`. The bytes are not on the log, because every server holds the log in memory. The value is small and never changes, so a signature that covers the field covers the digest, and somebody who swaps the content is found out.

**Upload first, answer second.** `POST /api/v1/instances/{id}/files/{field}` takes the raw bytes and answers the value. Nothing about the request changed yet. The client puts the value into the field with the draft edit, the submit or the completion that it would send anyway. So an upload that breaks off leaves no half answer, and an answer keeps its one way onto the log.

**The engine checks the answer.** A client may only name a file that was uploaded for this field of this request, in exactly the words of the store. The check is a pure function; the server reads the rows and hands them in (I6).

**Whoever changes the field uploads, and whoever reads the field downloads.** There is no permission of its own for files. A field that a person may not see answers `404`, as if it held no file (I8).

**The content says what it is.** The server compares the first bytes with the ending of the name and takes the types of a short list. HTML, SVG, scripts, programs and Office documents with macros are not on it. An old `.doc`, `.xls` or `.ppt` can hide a macro, and the server does not look for one. The type that a client sends is ignored.

**A content is a guest.** It is served as a download, with `nosniff`, with a policy that runs no script and with no cache. `inline=true` shows a PDF or an image. An image also gets the `sandbox` policy. A PDF does not, because browsers refuse to show a sandboxed one; its scripts belong to the viewer and never to our origin, and the policy forbids ours.

**PostgreSQL holds the bytes**, one row for each file. An installation has one thing to back up, an upload and its row land together, and the browser edition works as it is. The limit is 20 MB for each file, by `files.maxMegabytes`.

**One person does not fill the disk.** A person uploads at most 1,000 MB in 24 hours, by `files.dailyMegabytes`, whichever drafts they open for it. A request holds at most 200 files.

**The digest is checked.** A download whose bytes do not have the digest of the log answers an error and not the bytes, so a content that somebody changed in the database is found out by the first reader.

**What nobody sent goes.** The worker removes a file a day after its upload when the request does not hold it and no submit and no completion ever did. A file that somebody decided on stays, also when a later one took its place.

**A redaction takes the content for good.** `file.redacted@1` needs `org.redact` and a reason (D5). The bytes go in the same transaction. The name, the digest and the signatures stay, and the file answers `410`.

## Alternatives

- **The bytes on the log.** Rejected: a few large files would fill the memory of every server, and nothing could ever be removed.
- **An object store that speaks S3.** Not now. `FileStore` in `server/files.ts` is three calls: `put`, `get` and `remove`. An object store needs a second backup, a second set of credentials and a sweep for uploads whose transaction failed. It is worth that when an installation has more files than its database should carry, at about 100 GB. Then `put` writes the object before the row commits, under the id of the file, and the sweep also removes objects without a row.
- **`multipart/form-data`.** Rejected: the body has one part, and a parser of untrusted headers is one more thing to get wrong.
- **A scan for malware in the server.** Not built. A proxy or the machine of the reader does it. The list of types keeps out what runs by a double click.

## Consequences

- An older request holds a bare name. It stays valid and has no content.
- A proxy in front of the server needs a body limit of at least the same size.
- A backup file of format 2 holds the contents, up to 256 MB. A larger store needs `pg_dump`.
- An organization can read what its people attach. CoForms does not encrypt a content apart from the database.

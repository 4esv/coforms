# Flow definition schemas

One `v<N>.json` for each integer `schemaVersion` (MVP.md 9.1, DF-1). The engine reads every earlier version and writes only the latest (9.3).

A compatible addition extends the current version in place: a document that was valid stays valid and means the same (`v2` gained the TypeScript rule node, #296, and `transitions`, ADR 0018). A change that breaks one of the two gets a new version and a migrator.

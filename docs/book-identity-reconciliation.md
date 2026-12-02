# Book identity reconciliation

Open Library can merge an old work ID into a replacement ID. Library, collection,
rating, and note requests reconcile the signed-in user's existing records with these
current IDs. A saved-book merge retains the oldest row (creation time, then ID),
unions its collection memberships, and keeps the furthest reading status:
Finished, Currently Reading, then To Be Read. Overlapping memberships retain their
earliest creation time. Duplicate ratings retain the most recently updated
rating, breaking ties by lowest ID, without resetting its timestamps.

Notes under old and replacement IDs all move to the current work ID, including
notes for books outside My Library. Every note keeps its ID, content, reference,
and creation/update timestamps; identical thoughts remain separate notes. New
notes use the resolved key, and filtering notes through either alias returns the
same list. Library note counts run after reconciliation in the same transaction
and include only the owner's notes. Editing/deleting notes by ID uses the same
per-user lock but does not require Open Library to be available.

Imports deduplicate aliases before inserting saved books. Their `added` and
`alreadySaved` arrays retain original request keys so the import review can match
its rows; the first requested alias of a newly saved work is `added` and further
aliases are `alreadySaved`. Saved-book responses use the current key and actual
reading status, and the client removes stale aliases from its saved-book state.

Reconciliation and the requested write share a transaction and a per-user lock.
Open Library lookups happen before the transaction, use the existing one-hour work
cache, and run at most six at a time per request. Unresolvable historical records
are preserved and retried later; a failed lookup for a requested work returns 502
rather than saving an unverified duplicate. No schema change is required.
While historical keys cannot be resolved, their notes remain stored under the
original key; merged views/counts converge when a later lookup succeeds.

To reconcile historical records for all users, explicitly run:

```bash
pnpm --dir server db:reconcile-books
```

This uses `DATABASE_URL` (or `server/.env`), updates existing data, and processes
users in batches. It is safe to rerun. Each user is reconciled atomically; unresolved
works or failed users are reported and cause a nonzero exit status, while other
users continue. The application does not run this command automatically.

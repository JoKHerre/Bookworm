---
id: COL-08-T-2
story: COL-08
sprint: 4
assignee: Shruti Saini
estimate_hours: 4
---

# Add authenticated CRUD endpoints for book notes

## Description

Serves COL-08 (add notes to books to keep track of different thoughts about them). This task lets a signed-in user create, retrieve, edit, and delete their own notes through the API. It builds on the `bookNotes` table from COL-08-T-1 and establishes the response contracts needed by the notes interface.

Each book may have multiple notes per user. Notes remain independent of saved-library records and collections. Quote endpoints (COL-09), frontend API helpers, writing/editing/deleting controls (COL-08-T-3), saved-note presentation (COL-08-T-4), and end-to-end UI testing (COL-08-T-5) are out of scope. Backend integration tests for these endpoints are included here. Pagination, searching note text, and note counts in My Library are also out of scope.

## Specs

### Files and shared contracts

- Add and export `notesRouter` in `server/src/routes/notes.ts`. Mount it at `/api/notes` in `createApp()` in `server/src/app.ts`, using the existing session-loading middleware and router-level `requireAuth` from `server/src/auth/middleware.ts`.
- Add shared Zod schemas `createNoteBody`, `updateNoteBody`, and `notesQuery` in `shared/notes.ts`. Reuse `openLibraryWorkKey` from `shared/books.ts` and `parsePositiveId()` from `server/src/routes/params.ts` without changing their existing consumers.
- Export `BookNoteResponse<D = string>` with exactly `id`, `bookKey`, `content`, `reference`, `createdAt`, and `updatedAt`; dates use `D`, and `reference` is `string | null`. Export `BookNotesResponse<D = string>` containing `{ notes: BookNoteResponse<D>[] }`. HTTP timestamps are ISO 8601 strings. Do not expose `userId`, session data, or other internal columns.
- Use the existing `ApiError` shape from `shared/api.ts`: `{ "error": "message" }`.

### Endpoints

| Endpoint                    | Input                                                                                                                           | Successful response                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `POST /api/notes`           | JSON `{ "bookKey": "/works/OL45804W", "content": "My thoughts", "reference": "Chapter 3" }`; `reference` may be omitted or null | HTTP 201 with one `BookNoteResponse` object                                                                     |
| `GET /api/notes`            | No query, or one optional `bookKey` query parameter                                                                             | HTTP 200 with `{ "notes": [...] }`, containing only the signed-in user's notes, optionally limited to that book |
| `GET /api/notes/:noteId`    | Valid note ID belonging to the signed-in user                                                                                   | HTTP 200 with one `BookNoteResponse` object                                                                     |
| `PATCH /api/notes/:noteId`  | JSON containing `content`, `reference`, or both                                                                                 | HTTP 200 with the updated `BookNoteResponse` object                                                             |
| `DELETE /api/notes/:noteId` | Valid note ID belonging to the signed-in user                                                                                   | HTTP 204 with an empty response body                                                                            |

### Creation and retrieval

- Derive the owner exclusively from `res.locals.user.id`. A create request cannot supply an owner, ID, or timestamp.
- Each valid POST creates a distinct note, including repeated requests with identical user, book key, and content. Do not upsert or deduplicate notes.
- Creation requires no saved-book row, creates no library or collection records, and makes no Open Library request. The database generates the ID and initial timestamps; an omitted reference is stored and returned as null.
- List results are ordered by `updated_at` descending, then `id` descending to break ties deterministically. No matching notes returns HTTP 200 with `{ "notes": [] }`.
- The optional book filter is an exact work-key match. It must not change ownership filtering. Reject unknown query fields, repeated `bookKey` parameters, nested/non-string values, and malformed keys with HTTP 400 and `{ "error": "Invalid book key" }`.
- A note created through POST is returned by subsequent list and detail requests with the same ID, text, reference, and timestamps.

### Editing and deletion

- PATCH accepts only `content` and `reference`, with at least one present. Omitted fields retain their stored values. An explicit `reference: null` clears the reference. Content cannot be cleared to null or empty text.
- A successful PATCH preserves ID, owner, book key, and `created_at`. Explicitly set `updated_at` to the server's current time, including when the supplied text matches its previous value. The returned timestamps must match the stored record; do not require the new value to be strictly greater when requests occur within the same clock resolution.
- An invalid edit changes nothing, including `updated_at`. Use a single owner-scoped UPDATE that changes only supplied fields and the update timestamp; do not rewrite omitted fields from a prior read.
- DELETE removes exactly the matching owned note. It preserves the user, sibling notes for the same book, other users' notes, saved books, and collections. A subsequent detail request or repeated deletion returns 404, and list results no longer include the note.

### Validation and errors

- Create and update bodies must be strict JSON objects. Reject unknown properties, arrays, null bodies, missing required fields, wrong field types, and empty PATCH objects with HTTP 400 and `{ "error": "Invalid note" }`. In particular, reject submitted `userId`, `id`, `createdAt`, `updatedAt`, and PATCH `bookKey` rather than silently ignoring them.
- Book keys must satisfy the full database format from COL-08-T-1: `/works/OL` followed by one or more ASCII digits and a final uppercase `W`, with no surrounding whitespace or line breaks. Reuse the shared validator and add notes-specific refinement if needed; do not weaken the database check or change unrelated API behavior.
- Content contains 1–10,000 PostgreSQL characters and at least one non-whitespace character. Reference is omitted/null or contains 1–100 PostgreSQL characters and at least one non-whitespace character. Match COL-08-T-1's database rules, including rejection of whitespace-only spaces, tabs, and line breaks. Preserve valid Unicode, punctuation, surrounding whitespace, and line breaks exactly; do not trim or interpret markup.
- Count Unicode code points for application length validation, for example with `[...value].length`, rather than JavaScript UTF-16 `.length`. Reject the null character (`\u0000`) in text before writing because PostgreSQL text cannot store it. Map violations of the three named `book_notes` check constraints to HTTP 400 `{ "error": "Invalid note" }` as a final safeguard, including errors wrapped in Drizzle's `cause`. Unexpected errors continue to the existing application error handler.
- Validate `:noteId` with `parsePositiveId()`: decimal digits representing an integer from 1 to 2,147,483,647. Invalid IDs return HTTP 400 `{ "error": "Invalid note ID" }` before a database lookup. Do not accept partial numeric strings, negatives, zero, decimal points, exponent notation, or overflow.
- For valid IDs, a nonexistent note and another user's note both return HTTP 404 `{ "error": "Note not found" }` for detail, PATCH, and DELETE. Use the same response to avoid revealing another user's note existence. With otherwise valid input, these rejected operations leave all records unchanged.
- Every endpoint returns HTTP 401 `{ "error": "Not logged in" }` when the session is missing, invalid, or expired, with no note returned or changed. Run authentication before notes-specific ID, query, and body validation. Preserve the existing global JSON-parser behavior: malformed JSON returns HTTP 400 `{ "error": "Bad request" }`, and oversized JSON returns HTTP 413 `{ "error": "Payload Too Large" }`; parsing occurs before router authentication.

### Test touchpoints

- Add backend integration tests in `server/backend_tests/notes.test.ts` using the real `createApp()` from `server/src/app.ts`, HTTP `fetch`, and PostgreSQL. These tests exercise all five endpoints, `notesRouter`, the three shared Zod schemas, and the response contracts described above.
- Reuse `assertTestDatabaseUrl()`, `startTestServer()`, `createTestBookKey()`, and `eq` from `server/backend_tests/test-utils.ts`; `generateSessionToken()` and `createSession()` from `server/src/db/session.ts`; and `db`/`pool` from `server/src/db/index.ts`. Use `users`, `sessions`, `bookNotes`, and saved-book/collection fixtures from `server/src/db/schema.ts` as needed for ownership and preservation assertions.
- Exercise the real `loadSession`/`requireAuth` path through session cookies. Do not mock authentication or replace the database with an in-memory store. Seed explicit older or tied update timestamps directly in the database for deterministic ordering/edit tests, avoiding timing-dependent sleeps.
- Existing `server/backend_tests/schema.test.ts` retains COL-08-T-1 database coverage. No new test renders a UI or calls an external book service.

## Requirements

- Use existing Express, Zod, Drizzle ORM, PostgreSQL, and Node test tooling. Add no dependencies, tables, columns, or migration system; preserve COL-08-T-1 constraints and deletion rules.
- Scope every SELECT, UPDATE, and DELETE on notes by the session user's ID. Detail/update/delete predicates must include both note ID and owner ID; never authorize only with a client-supplied ID. Derive ownership on INSERT from the session.
- Use parameterized Drizzle queries. Keep content as plain stored text, preserving its formatting. Leave rendering and output escaping to the later frontend tasks.
- Preserve existing authentication/session behavior, global error handling, library/import/collection/rating API contracts, and existing data. Successful or rejected note requests must not alter unrelated records.
- Use `node:test` and `node:assert/strict`. Run database tests only against `bookworm_test`, guard before opening connections, use unique temporary fixtures, and close the HTTP server and database pool with cleanup even after failures.
- Apply the existing schema to the test database using `pnpm --dir server db:push` with `DATABASE_URL` explicitly targeting `bookworm_test`. Verify with `pnpm --dir server test` using that same URL and root `pnpm typecheck`.

## Acceptance criteria

1. POST returns 201 with the specified public note fields, generated ID, matching initial timestamps, session-derived ownership, and null reference when omitted; no saved-library record is required or created.
2. Repeated valid POST requests create distinct notes for the same user/book, including identical content.
3. GET list returns only the signed-in user's notes in descending update-time/ID order, with exact optional book filtering and an empty array when none match.
4. GET detail returns the complete specified public representation of an owned note, matching stored values and exposing no owner/session fields.
5. PATCH changes only supplied content/reference fields, supports clearing the reference, preserves identity/book/creation time, and explicitly refreshes the stored and returned update timestamp.
6. DELETE returns an empty 204 response, removes only the target note, and leaves the owner, sibling notes, other users' notes, saved books, and collections unchanged; later detail/deletion returns 404.
7. Missing, invalid, and expired sessions receive the specified 401 response on every endpoint, without reading or modifying notes; router authentication precedes notes-specific validation.
8. Another user's note and a nonexistent note both produce the specified 404 response on detail, PATCH, and DELETE, with no data changed.
9. Invalid path IDs produce the specified 400 response on all three ID routes; invalid list queries produce their specified 400 response.
10. POST and PATCH reject all specified invalid bodies with the correct 400 response and no changed data/timestamps, including empty PATCH, immutable/unknown fields, invalid text lengths/types, whitespace-only text, null characters, and invalid create book keys.
11. Boundary-length content/references, Unicode including emoji, multiline text, and surrounding whitespace round-trip unchanged; omitted PATCH fields are preserved and optional null references are accepted.
12. Malformed and oversized JSON retain the existing application-level 400/413 responses, and unexpected errors are not exposed as database internals in HTTP responses.
13. All new endpoint tests, existing backend regression tests, and root type checks pass.

## Tests

Each test below lives in `server/backend_tests/notes.test.ts` and uses `node:test` and `node:assert/strict`. Tests start the real `createApp()` and send HTTP requests with real session cookies against the guarded `bookworm_test` database. Temporary users and dependent records are cleaned up, and the HTTP server and database pool are closed after the tests.

| Test name                                                                           | Setup                                                                                                                                                                                                                | Asserts                                                                                                                                                                                                | Criterion |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `COL-08-T-2 creates a private note without saving the book`                         | Create a signed-in user with no saved books or collections; POST valid notes with omitted and explicit-null references                                                                                               | Each request returns 201 with the exact public fields, generated ID, matching initial ISO timestamps, null reference, and session-derived owner in storage; no saved-book or collection row is created | 1, 4, 11  |
| `COL-08-T-2 creates separate notes for repeated content`                            | POST identical content twice for one user/book and once for another user with the same book key                                                                                                                      | All three requests return 201 with distinct note IDs; the first user owns two rows and the second owns one                                                                                             | 2         |
| `COL-08-T-2 lists owned notes with exact book filtering and deterministic ordering` | Seed two owners and multiple books with older and tied update times; request unfiltered, book-filtered, and empty lists                                                                                              | Responses return only the signed-in user's matching notes, ordered by update time then ID descending; unmatched filters and users without notes return an empty array                                  | 3         |
| `COL-08-T-2 reads a created note by ID`                                             | POST a note with a reference, then retrieve its detail, list, and stored row                                                                                                                                         | Creation returns 201; detail returns 200; all representations agree on the specified public fields, including ISO timestamps, with no internal owner/session fields exposed                            | 1, 3, 4   |
| `COL-08-T-2 partially edits notes and refreshes their update time`                  | Seed an owned note; reset its update timestamp to an old value before PATCH requests for content only, reference only, both fields, null reference, and unchanged text                                               | Each edit returns 200, changes only supplied fields, preserves identity/owner/book/creation time, clears a null reference, and refreshes the stored and returned timestamp; subsequent GET matches     | 5, 11     |
| `COL-08-T-2 deletes only the requested note`                                        | Seed an owned note, a sibling note, another owner's note, and saved-book/collection/membership records; DELETE the target, then request its detail, delete it again, and list remaining notes                        | Deletion returns an empty 204; only the target disappears; owner and unrelated records remain unchanged; later detail/deletion return 404 and the list contains only the sibling                       | 6         |
| `COL-08-T-2 requires a valid session for every endpoint`                            | Exercise all five endpoints using missing, invalid, and expired session cookies, including requests with invalid IDs, query parameters, or bodies                                                                    | Every request returns 401 with `Not logged in` before notes-specific validation; existing note rows remain unchanged                                                                                   | 7         |
| `COL-08-T-2 hides other users notes and missing notes`                              | Create an owner's note and a known deleted note ID; use another signed-in user to request detail, PATCH, and DELETE for both IDs                                                                                     | Every request returns the same 404 `Note not found` response; the owner's note remains unchanged and the requesting user gains no notes                                                                | 8         |
| `COL-08-T-2 rejects invalid IDs and list queries`                                   | Exercise all three ID routes with zero, negative, fractional, exponent, overflowing, partially numeric, and whitespace-containing IDs; send malformed, unknown, repeated, and nested-looking list query parameters   | Invalid IDs return 400 `Invalid note ID`; invalid queries return 400 `Invalid book key`; the original note remains unchanged                                                                           | 9         |
| `COL-08-T-2 rejects invalid create and edit bodies without changing data`           | Send table-driven POST/PATCH requests with missing/null/array/primitive bodies, wrong types, extra or immutable fields, empty PATCH, bad book keys, invalid text lengths, whitespace-only text, and null characters  | Each request returns 400 `Invalid note`; no new note is inserted and the existing row, including its update timestamp, remains unchanged                                                               | 10        |
| `COL-08-T-2 round trips valid text at character boundaries`                         | POST and PATCH content of 1 and 10,000 code points and references of 1 and 100 code points, including Unicode/emoji, multiline text, markup-like text, and surrounding whitespace; GET each note and inspect storage | Creation returns 201 and edits return 200; response, retrieval, and stored values preserve the exact text and public representation                                                                    | 11        |
| `COL-08-T-2 preserves global JSON parser error responses`                           | Send malformed and oversized raw JSON to POST and PATCH, with and without a valid session cookie                                                                                                                     | Malformed JSON returns 400 `Bad request`; oversized JSON returns 413 `Payload Too Large`; note rows remain unchanged                                                                                   | 12        |

### Regression checks

| Test name                | Setup                                                                                                               | Asserts                                                         | Criterion |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | --------- |
| Backend regression suite | Apply the existing schema to `bookworm_test`, set `DATABASE_URL` to that database, and run `pnpm --dir server test` | New notes integration tests and all existing backend tests pass | 13        |
| Project type checking    | Run root `pnpm typecheck` with the existing dependencies installed                                                  | Frontend and backend type checking exit successfully            | 13        |

Unexpected errors continue to the existing application error handler. Do not add production failure switches solely for tests.

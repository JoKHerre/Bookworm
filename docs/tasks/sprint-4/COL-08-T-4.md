---
id: COL-08-T-4
story: COL-08
sprint: 4
assignee: Shruti Saini
estimate_hours: 2.5
---

# Display the signed-in user's saved notes on book details

## Description

Serves COL-08 (add notes to books to keep track of different thoughts about them). This task gives users a read-only view of their saved notes for the book they are viewing. It uses the database from COL-08-T-1 and the authenticated retrieval endpoint from COL-08-T-2.

Show a dedicated “My Notes” section on the book details page, with note text, optional page/chapter reference, last-updated date, and expandable previews for long notes. Loading, empty, error/retry, and signed-out states are included. Notes remain visible even when the book is not saved in My Library.

Creating/editing/deleting notes and their controls belong to COL-08-T-3. Quotes and combined Notes/Quotes tabs belong to COL-09 or later integration. My Library note indicators, a cross-book notes page, searching, pagination, and end-to-end mutation testing (COL-08-T-5) are out of scope. No backend or database changes are required.

## Specs

### Files and API integration

- Add `getNotes(bookKey: string, signal?: AbortSignal): Promise<BookNoteResponse[]>` in `src/api/notes.ts`. Use the existing `apiRequest` and `userError` helpers from `src/api/client.ts` and response types from `shared/notes.ts`.
- Call only `GET /api/notes?bookKey=<encoded work key>`, constructing the query with `URLSearchParams`. Return the response's `notes` array without altering its order. Pass the abort signal through to `apiRequest`. Use “Could not load your notes.” as the fallback error message; preserve abort errors and existing global 401/session-expiration handling.
- Add `BookNotesSection` in `src/components/BookNotesSection.tsx`, with styling in `src/components/BookNotesSection.css`. It accepts the current `bookKey` and an `onLogin` callback. Read the current user and authentication-loading state through the existing `useAuth` hook in `src/auth/useAuth.ts`.
- Integrate the section into `src/pages/BookDetailsPage.tsx` after the summary/tags and before Library Availability. Render it only after book details load successfully, using the resolved book's work key. Preserve the existing merged-work redirect; do not request notes under the old key while redirecting.
- Connect the login action to the page's existing `useLoginToFinish()` flow from `src/library/useSavedBooks.ts` so the user can return to the same book after logging in. Fetch/display behavior does not depend on saved-library membership.

### Section states

| State                        | Observable behavior                                                                                                                      |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication still loading | Do not fetch or display private notes, a notes-empty message, or a premature login prompt                                                |
| Signed out                   | Show the “My Notes” heading, “Log in to view your notes for this book.”, and a “Log in to view notes” button; make no notes request      |
| Signed in, notes loading     | Show “My Notes”, “Only visible to you”, and “Loading your notes...” in a status element; mark the section busy and hide previous results |
| Signed in, empty success     | Show “No notes yet for this book.”; do not show an add-note button in this task                                                          |
| Signed in, nonempty success  | Show all returned notes as separate cards in an accessible list, preserving the API's most-recently-updated-first order                  |
| Request failed               | Show “Could not load your notes.” in an alert and a “Retry loading notes” button; do not describe the failure as an empty list           |
| Retry in progress            | Clear the error, show the loading state, and make a new request for the current book and user                                            |

- Authentication and notes loading are separate states. A signed-in user sees either loading, error, empty success, or saved notes; do not combine a success/empty state with a pending or failed request.
- A notes error must not prevent the rest of the book details page, availability, ratings, or collections from working.

### Note cards

- Each list item represents one note identified by its stable `id`. Display the note's `content` as plain React text, its `reference` when non-null, and an “Updated <date>” label based on `updatedAt`. Do not display an empty reference label for null references, an owner ID, or internal fields.
- Format dates using the viewer's locale/time zone with year, month, and day. Use a semantic `<time dateTime={updatedAt}>` element containing the formatted date. Do not require a fixed English date string in tests or display a relative time that becomes stale.
- Preserve content/reference line breaks and spaces with appropriate CSS such as `white-space: pre-wrap`, and wrap long unbroken text so the page does not overflow on narrow screens. Never use `dangerouslySetInnerHTML` or interpret note text as HTML/Markdown.
- Notes containing at most 300 Unicode code points display in full without an expansion control. Longer notes initially show the first 300 code points followed by an ellipsis and a “Show more” button. Count/slice by code points so emoji are not split into invalid UTF-16 fragments.
- Expanding shows the entire original content and changes the button to “Show less”; collapsing restores the preview. Track expansion independently by note ID, not list position. Buttons use `aria-expanded` and `aria-controls` targeting the associated text, and have accessible names that distinguish their notes (for example, “Show more of note 42”).
- Expansion changes presentation only: do not modify saved text or make another API request. New book/user contexts start with previews collapsed.
- Do not add disabled or placeholder create/edit/delete controls or an empty Quotes tab. Keep the section suitable for adding working controls in COL-08-T-3.

### Request lifecycle and privacy

- Fetch when the signed-in user and current book are available, and refetch after an explicit retry or a change of book/user. Identify the context by both `bookKey` and user ID, not only the book.
- Immediately stop displaying the previous context's notes when the book changes, the user signs out, or a different account becomes active. Reset errors and expansion state for the new context.
- Abort in-flight requests on unmount and context changes. Ignore late results, errors, and completion callbacks from an aborted/obsolete request so they cannot overwrite current notes or reveal the previous user's text. Use a keyed inner component or equivalent state ownership to avoid briefly rendering old notes before an effect resets state.
- A request returning 401 follows existing global unauthorized handling and switches to the signed-out view when auth state changes; do not retain private note cards or introduce a separate login/session mechanism.
- Reloading the book page retrieves saved notes again from the backend. No persistence in local storage or browser-global notes cache is introduced.

## Requirements

- Reuse React, existing authentication/login helpers, the shared notes response types, and the existing API client. Add no runtime dependencies or backend/schema changes.
- Keep this slice read-only: no POST, PATCH, or DELETE requests, mutation helpers, note forms, or automatic saving of books to My Library.
- Match the current book details page's palette, spacing, and responsive layout. Use semantic section/heading/list elements, visible keyboard focus, accessible status/error feedback, and keyboard-operable buttons.
- Preserve existing book loading/error behavior, canonical-key redirects, navigation, saving, reading status, ratings, collections, availability, ISBNs, and similar-book sections.
- Tests use existing Vitest, React Testing Library, and user-event conventions. Stub HTTP responses or the notes API; do not require a real database or Open Library for frontend tests. Clean up stubs and pending requests between tests.

## Acceptance criteria

1. `getNotes()` sends the encoded current work key to the existing GET endpoint, passes cancellation through, returns the notes array in API order, and maps failures to the specified fallback without swallowing aborts.
2. A successfully loaded book details page contains “My Notes” in the specified position and uses its resolved work key; failed/loading book details and a pending merged-work redirect do not initiate notes loading.
3. Authentication loading makes no notes request or premature login/empty display; a signed-out visitor sees the specified prompt/button and can enter the existing login-and-return flow.
4. A signed-in visitor sees the specified private loading state, then an empty message or separate cards for all returned notes in API order, including for a book outside My Library.
5. Each card preserves plain text and whitespace, displays only a non-null reference, and includes the correct updated-date `<time>` element without exposing internal owner/session data.
6. Notes of at most 300 code points display fully; longer notes support independent, accessible Show more/Show less controls that preserve Unicode and make no additional request.
7. A failed notes request shows the specified alert and retry control without an empty-success message or disruption to the rest of the page; retry can successfully replace the error with saved notes or an empty result.
8. Book changes, sign-out, account changes, and unmount cancel obsolete requests and clear prior private data; late responses cannot replace the new context's state or restore signed-out notes.
9. The section is keyboard accessible and readable on narrow screens, with long content/references wrapping without horizontal page overflow.
10. New API/component/page tests and existing frontend tests pass, and project lint, formatting, type checking, and production build pass.

## Tests

| Test name                                                        | Setup                                                                                                                                                          | Asserts                                                                                                                                              | Criterion |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `COL-08-T-4 fetches notes for an encoded work key`               | In `src/api/notes.test.ts`, stub `fetch` with a notes response and call `getNotes()` with a signal                                                             | Correct GET URL and signal; notes returned unchanged in API order                                                                                    | 1         |
| `COL-08-T-4 handles notes request failures and cancellation`     | In `src/api/notes.test.ts`, simulate HTTP/network failures and an aborted request                                                                              | Specified fallback error, existing 401 handling retained, and abort rejection passed through                                                         | 1         |
| `COL-08-T-4 integrates notes for the resolved book`              | In `src/pages/BookDetailsPage.test.tsx`, render loaded, loading, failed, and merged-work cases with the notes component/API controlled                         | Correct placement and resolved key; no notes request for a failed/loading book or the old key during redirect                                        | 2         |
| `COL-08-T-4 waits for authentication and offers login`           | In `src/components/BookNotesSection.test.tsx`, render auth-loading and signed-out states; test the page login callback in `src/pages/BookDetailsPage.test.tsx` | No private fetch or premature empty/login state while auth loads; signed-out prompt/button uses the existing return-to-book login flow               | 3         |
| `COL-08-T-4 shows private loading, empty, and saved-note states` | In `src/components/BookNotesSection.test.tsx`, resolve deferred requests with zero and multiple notes; use an unsaved book in page integration                 | Specified mutually exclusive states, privacy label, all cards in API order, and no saved-library dependency                                          | 4         |
| `COL-08-T-4 preserves note text, references, and update dates`   | Render multiline/markup-like content, null and non-null references, and known ISO timestamps                                                                   | Plain text and references rendered as specified; semantic time has the correct datetime and locale-formatted date; no internal fields displayed      | 5         |
| `COL-08-T-4 expands long notes independently without refetching` | Render content of 300 and 301 code points including emoji and multiple long notes; toggle controls with user-event                                             | Boundary behavior, intact Unicode, full-text restoration, independent state, accessible expanded/controls attributes, and unchanged request count    | 6         |
| `COL-08-T-4 retries failed notes requests`                       | Reject the initial request, click retry, and resolve the next response                                                                                         | Alert and retry replace loading; no false empty success; retry transitions through loading to notes/empty success while book content remains usable  | 7         |
| `COL-08-T-4 discards obsolete notes on book and user changes`    | Change book/user and sign out with deferred requests pending; complete obsolete requests after the new context loads; also unmount and simulate 401            | Previous notes disappear immediately, old signals are aborted, stale callbacks cannot overwrite state, and sign-out/401 cannot restore private cards | 8         |
| `COL-08-T-4 supports keyboard use and narrow layouts`            | Use keyboard navigation for login/retry/expansion; inspect the rendered page at a narrow viewport with long unbroken content and references                    | Controls are operable with visible focus; text wraps without horizontal page overflow                                                                | 9         |

API tests live in `src/api/notes.test.ts`, section tests in `src/components/BookNotesSection.test.tsx`, and integration tests in `src/pages/BookDetailsPage.test.tsx`. Narrow-layout/focus styling is also checked visually in the browser because jsdom does not calculate page layout. Run existing frontend tests with `pnpm test` and regression checks with `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, and `pnpm build` for criterion 10.

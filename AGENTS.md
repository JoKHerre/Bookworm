# AGENTS.md

Notes for coding agents working on Bookworm. See [README.md](README.md) for setup.

## Environment

- This is a Nix machine. Use the dev shell (`nix develop`, or direnv via `.envrc`) for Node, pnpm, TypeScript and Postgres. Start the database with `db-start`.
- Tools that aren't installed (for example `gh`) run through Nix: `nix run nixpkgs#gh -- <args>`.
- The repo is a pnpm workspace (root = frontend, `server/` = API). Run `pnpm install` once at the root. Don't commit `package-lock.json` or `yarn.lock`.

## Layout

- `src/`: React + Vite frontend. API calls go through `src/api/`. Pages don't call `fetch` directly. Auth context lives in `src/auth/`.
- `server/`: Express API with Drizzle ORM. Schema is in `server/src/db/schema.ts`. `createApp()` is in `server/src/app.ts`.
- `shared/`: types, validation and helpers used by both sides. Its tests sit beside the code and run with Vitest.
- `docs/tasks/sprint-N/`: task specs.

## Checks

Run these before saying work is done. CI runs the same steps:

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm build
pnpm test                  # frontend + shared (Vitest, no DB)
pnpm --dir server test     # backend (node --test, needs Postgres)
```

- Backend tests refuse to run unless `DATABASE_URL` names the `bookworm_test` database. Set `DATABASE_URL=postgres://bookworm:bookworm@localhost:5432/bookworm_test`, run `pnpm --dir server db:push` once, then run the tests.
- New features need tests, including frontend tests (Testing Library, see `src/test/renderWithProviders.tsx`).
- For UI changes, run the app (`pnpm dev:all`) and look at it. Check spacing and margins at several widths. Page edges should line up with the header.

## Style

- Use the color palette tokens in `src/index.css` (cream, olive, gold, tan). Don't hard-code colors.
- Keep UI copy plain and short. Don't rewrite existing labels, placeholders or messages unless asked. Avoid wordy, "AI-sounding" text.
- Error messages should say what went wrong. Don't fall back to a bare "Something went wrong" when the cause is known.
- No narration comments that restate the code. Avoid bloat: unused exports, dead routes, duplicated logic.
- Don't add things that aren't needed yet (for example, rate limiting).

## Tasks, branches and commits

Work follows the course's [sprint task specifications](https://github.com/scottyUX/Software-engineering-in-the-age-of-ai/blob/main/resources/cse115a-sprint-task-specifications.md). Task IDs look like `COL-05-T-5` (story `COL-05`, task 5).

- Each task gets a spec at `docs/tasks/sprint-N/<TASK-ID>.md`. Frontmatter has `id`, `story`, `sprint`, `assignee` and `estimate_hours`. Sections are Description, Specs, Requirements, Acceptance criteria and Tests.
- The spec is the first commit on the task branch (`<TASK-ID>: task spec`), with only the task file in it. Task IDs are used once in the repo, in any sprint.
- Branch: `task/<TASK-ID>`. Commits: `<TASK-ID>: <lowercase imperative summary>`. Keep commits small and split by concern.
- Multi-task work uses stacked PRs, each task branch based on the previous one and the first one based on `main`. Use [GitHub stacked PRs](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs).
- Pull the latest `main` before starting new work.

### Tags and Repo Metrics

Tasks are graded in the [Repo Metrics app](https://cse115a-repo-metrics-production.up.railway.app/cse115a), which checks these tags. A missing or late tag costs the Process point.

- Right after committing the spec, tag it `<TASK-ID>-base` and push the tag, before writing any code. If the tag already exists on the remote, someone has that ID: pick a new one, don't force it.
- After tagging, never amend, rebase or force-push the spec commit. Spec changes go in a new commit. If the `-base` tag ends up off the first commit anyway, move it with `git tag -f <TASK-ID>-base <first commit sha>` and push.
- After the PR merges, tag the merge commit `<TASK-ID>-done` and push it. Then add the task in the Repo Metrics app and clear any checks marked for review.
- Pushing tags is outward-facing, so ask before pushing them.

## Pull requests

- **Don't open, merge or force-push PRs without asking first.** Usually the user wants to look at a live version before PRs go up.
- Title: `<TASK-ID>: <Sentence-case summary>`.
- Body: keep it short. Start with a line naming the story it serves and what it does, then `Spec: \`docs/tasks/sprint-N/<TASK-ID>.md\``, then a few terse bullets if needed, then the stack position (for example `Stacked PR 2/6 (base: task/IMP-01-T-1).`). Link the related issues. Look at recent merged PRs for examples.
- The issue tracker and sprint board on GitHub should match the real state of each story and task.

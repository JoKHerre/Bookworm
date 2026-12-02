# Bookworm

Bookworm is a web app for discovering books and organizing a personal library. Users can search Open Library by title or author, view book details, save books, track reading status, and rate books.

A React + Vite frontend with an Express backend and a PostgreSQL database.

Deployed on Vercel: https://bookworm-cyan-omega.vercel.app/

## Prerequisites

- [Node.js](https://nodejs.org/) 24 or newer (the backend runs TypeScript directly via Node's type stripping)
- [pnpm](https://pnpm.io/installation)
- [PostgreSQL](https://www.postgresql.org/) 16 or newer

The repo is a pnpm workspace: the frontend is the root package and the backend is `server/`, with one `pnpm-lock.yaml` for both. Don't commit `package-lock.json` or `yarn.lock`.

## Setup

```bash
git clone <repo-url>
cd Bookworm
```

### Database

#### Option A: Nix

With [Nix](https://nixos.org/download/) flakes enabled, the dev shell provides Node.js, pnpm, TypeScript and PostgreSQL 16, and sets `DATABASE_URL` for you:

```bash
nix develop
db-start
```

The first `db-start` creates the `bookworm` user and database, with data stored in `.pgdata/` (gitignored). Later runs just start Postgres on `localhost:5432`. Stop it with `db-stop`.

With [direnv](https://direnv.net/), run `direnv allow` once and the shell loads automatically

Then skip ahead to [Install and run](#install-and-run).

#### Option B: Native Postgres

Install and start Postgres.

macOS (Homebrew):

```bash
brew install postgresql@16
brew services start postgresql@16
```

Ubuntu / Debian:

```bash
sudo apt update && sudo apt install postgresql
sudo service postgresql start
```

Then create the user and database (macOS: `psql postgres`; Linux: `sudo -u postgres psql`):

```sql
CREATE USER bookworm WITH PASSWORD 'bookworm';
CREATE DATABASE bookworm OWNER bookworm;
```

Check the connection:

```bash
psql postgres://bookworm:bookworm@localhost:5432/bookworm -c 'SELECT 1;'
```

#### Option C: Docker

```bash
docker run --name bookworm-db -e POSTGRES_USER=bookworm -e POSTGRES_PASSWORD=bookworm -e POSTGRES_DB=bookworm -p 5432:5432 -d postgres:16
```

### Install and run

One install at the repo root covers the frontend and the backend:

```bash
pnpm install
```

Outside the Nix shell, create the backend's env file. The defaults match the database above:

```bash
cp server/.env.example server/.env
```

Create the tables, then start everything:

```bash
pnpm --dir server db:push
pnpm dev:all
```

- Frontend: <http://localhost:5173>
- API: <http://localhost:3001>

## Importing books

Books can be imported from a CSV file with a header row. The supported columns are:

| Column     | Required | Description                                      |
| ---------- | -------- | ------------------------------------------------ |
| `title`    | Yes      | The book's title                                 |
| `author`   | No       | The book's author                                |
| `isbn`     | No       | ISBN-10 or ISBN-13                               |
| `book_key` | No       | Open Library work key, such as `/works/OL45883W` |

Column names are not case-sensitive and may appear in any order. Files must end in `.csv`, be non-empty, and be at most 1 MB with at most 500 rows. The rules live in [`shared/bookImport.ts`](shared/bookImport.ts).

## Database schema

Tables are defined in [`server/src/db/schema.ts`](server/src/db/schema.ts) with [Drizzle ORM](https://orm.drizzle.team/). After editing the schema, or after pulling someone else's schema changes, sync your local database:

```bash
pnpm --dir server db:push
```

`db:push` diffs `schema.ts` against your database and applies the changes directly, with no migration files. It asks for confirmation before anything that would delete data.

## Redirected book identities

Bookworm reconciles merged Open Library records so saved books, collections,
ratings, and notes use the surviving work ID. To reconcile historical records
for all users, run from the repository root:

```bash
pnpm --dir server db:reconcile-books
```

The command updates the database specified by `DATABASE_URL` (or `server/.env`)
and is safe to rerun. It is not run automatically.

See [Book identity reconciliation](docs/book-identity-reconciliation.md) for
preservation rules, implementation details, and failure handling.

## Scripts

From the repo root:

| Command             | Description                                 |
| ------------------- | ------------------------------------------- |
| `pnpm dev:all`      | Run the backend and frontend together       |
| `pnpm dev`          | Run only the Vite dev server                |
| `pnpm dev:server`   | Run only the Express server                 |
| `pnpm build`        | Build the frontend into `dist/`             |
| `pnpm preview`      | Preview the production build                |
| `pnpm lint`         | Run ESLint                                  |
| `pnpm lint:fix`     | Run ESLint with auto-fix                    |
| `pnpm format`       | Format files with Prettier                  |
| `pnpm format:check` | Check formatting with Prettier              |
| `pnpm typecheck`    | Type-check the frontend and backend         |
| `pnpm test`         | Run frontend and shared unit tests (Vitest) |

From `server/` (or `pnpm --dir server <script>` from the root):

| Command          | Description                                       |
| ---------------- | ------------------------------------------------- |
| `pnpm dev`       | Run the API, restarting on file changes           |
| `pnpm start`     | Run the API without watching                      |
| `pnpm typecheck` | Type-check the backend                            |
| `pnpm test`      | Run backend tests (`node --test`, needs Postgres) |
| `pnpm db:push`   | Sync the database with `schema.ts`                |
| `pnpm db:studio` | Open Drizzle Studio to browse the database        |

### Running backend tests

Backend tests refuse to run unless `DATABASE_URL` points to a dedicated `bookworm_test` database. Create it once, push the schema, and run the tests:

```bash
psql postgres://bookworm:bookworm@localhost:5432/postgres -c "CREATE DATABASE bookworm_test OWNER bookworm;"
DATABASE_URL=postgres://bookworm:bookworm@localhost:5432/bookworm_test pnpm --dir server db:push
DATABASE_URL=postgres://bookworm:bookworm@localhost:5432/bookworm_test pnpm --dir server test
```

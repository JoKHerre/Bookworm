import { and, eq, inArray, sql } from "drizzle-orm";
import { READING_STATUSES } from "../../../shared/readingStatus.ts";
import { db } from "../db/index.ts";
import {
  bookNotes,
  bookRatings,
  collectionBooks,
  savedBooks,
} from "../db/schema.ts";
import { resolveBookKey } from "./openLibrary.ts";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const BOOK_IDENTITY_LOCK_NAMESPACE = 1129270320;

export class BookIdentityError extends Error {
  readonly status = 502;
  constructor(options: ErrorOptions) {
    super("Could not verify this book's identity. Please try again.", options);
  }
}

// All cooperating book-data writers use the same per-user lock. Fetch
// upstream records BEFORE opening a transaction so slow lookups hold no locks.
export function withUserBookLock<T>(
  userId: number,
  operation: (tx: Transaction) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(${BOOK_IDENTITY_LOCK_NAMESPACE}, ${userId})`,
    );
    return operation(tx);
  });
}

async function reconcile(
  tx: Transaction,
  userId: number,
  canonical: (key: string) => string,
) {
  const books = await tx
    .select()
    .from(savedBooks)
    .where(eq(savedBooks.userId, userId))
    .orderBy(savedBooks.createdAt, savedBooks.id);
  const groups = new Map<string, typeof books>();
  for (const book of books) {
    const key = canonical(book.bookKey);
    const group = groups.get(key) ?? [];
    group.push(book);
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    const [survivor, ...duplicates] = group;
    if (!survivor || (group.length === 1 && survivor.bookKey === key)) continue;
    const duplicateIds = duplicates.map((book) => book.id);
    if (duplicateIds.length) {
      const memberships = await tx
        .select()
        .from(collectionBooks)
        .where(
          and(
            eq(collectionBooks.userId, userId),
            inArray(collectionBooks.savedBookId, duplicateIds),
          ),
        );
      for (const membership of memberships) {
        await tx
          .insert(collectionBooks)
          .values({ ...membership, savedBookId: survivor.id })
          .onConflictDoUpdate({
            target: [collectionBooks.collectionId, collectionBooks.savedBookId],
            set: {
              createdAt: sql`least(${collectionBooks.createdAt}, excluded.created_at)`,
            },
          });
      }
      // Transfer memberships first; cascading deletes now remove only the
      // redundant copies, and release the canonical key's unique constraint.
      await tx
        .delete(savedBooks)
        .where(
          and(
            eq(savedBooks.userId, userId),
            inArray(savedBooks.id, duplicateIds),
          ),
        );
    }
    const readingStatus = group.reduce(
      (status, book) =>
        READING_STATUSES.indexOf(book.readingStatus) >
        READING_STATUSES.indexOf(status)
          ? book.readingStatus
          : status,
      survivor.readingStatus,
    );
    await tx
      .update(savedBooks)
      .set({ bookKey: key, readingStatus })
      .where(
        and(eq(savedBooks.id, survivor.id), eq(savedBooks.userId, userId)),
      );
  }

  // Most recently edited rating wins; ties choose the lowest ID. Do not
  // change its timestamps merely because its book received a replacement key.
  const ratings = await tx
    .select()
    .from(bookRatings)
    .where(eq(bookRatings.userId, userId));
  const ratingGroups = new Map<string, typeof ratings>();
  for (const rating of ratings) {
    const key = canonical(rating.bookKey);
    const group = ratingGroups.get(key) ?? [];
    group.push(rating);
    ratingGroups.set(key, group);
  }
  for (const [key, group] of ratingGroups) {
    group.sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id - b.id,
    );
    const [survivor, ...duplicates] = group;
    if (!survivor || (group.length === 1 && survivor.bookKey === key)) continue;
    if (duplicates.length)
      await tx.delete(bookRatings).where(
        and(
          eq(bookRatings.userId, userId),
          inArray(
            bookRatings.id,
            duplicates.map((rating) => rating.id),
          ),
        ),
      );
    await tx
      .update(bookRatings)
      .set({ bookKey: key })
      .where(
        and(eq(bookRatings.id, survivor.id), eq(bookRatings.userId, userId)),
      );
  }

  // Notes are independent thoughts, not duplicates to collapse. Change only
  // their book key, preserving IDs, contents, references, and both timestamps.
  const noteKeys = await tx
    .selectDistinct({ key: bookNotes.bookKey })
    .from(bookNotes)
    .where(eq(bookNotes.userId, userId));
  for (const { key } of noteKeys) {
    const resolved = canonical(key);
    if (key === resolved) continue;
    await tx
      .update(bookNotes)
      .set({ bookKey: resolved })
      .where(and(eq(bookNotes.userId, userId), eq(bookNotes.bookKey, key)));
  }
}

// Resolve every stored key, including old keys when a request arrives directly
// at the replacement URL. No persistent alias table or schema change is needed:
// successful reconciliation stores the current key on existing rows.
export async function withBookIdentity<T>(
  userId: number,
  requestedKeys: string[],
  operation: (
    tx: Transaction,
    canonical: (key: string) => string,
    unresolved: string[],
  ) => Promise<T>,
) {
  const [books, ratings, notes] = await Promise.all([
    db
      .select({ key: savedBooks.bookKey })
      .from(savedBooks)
      .where(eq(savedBooks.userId, userId)),
    db
      .select({ key: bookRatings.bookKey })
      .from(bookRatings)
      .where(eq(bookRatings.userId, userId)),
    db
      .selectDistinct({ key: bookNotes.bookKey })
      .from(bookNotes)
      .where(eq(bookNotes.userId, userId)),
  ]);
  const keys = [
    ...new Set([
      ...requestedKeys,
      ...books.map((book) => book.key),
      ...ratings.map((rating) => rating.key),
      ...notes.map((note) => note.key),
    ]),
  ];
  const resolved = new Map<string, string>();
  const failures = new Map<string, unknown>();
  // Bound external requests for large libraries/imports. The work cache shares
  // concurrent lookups and retries failures rather than caching a guessed key.
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, keys.length) }, async () => {
      while (cursor < keys.length) {
        const key = keys[cursor++]!;
        try {
          resolved.set(key, await resolveBookKey(key));
        } catch (error) {
          failures.set(key, error);
        }
      }
    }),
  );
  for (const key of requestedKeys) {
    if (failures.has(key))
      throw new BookIdentityError({ cause: failures.get(key) });
  }
  // An unrelated missing/deleted work must not make the user's entire library
  // unusable. Preserve unresolved historical rows and retry on the next visit.
  const canonical = (key: string) => {
    const visited = new Set<string>();
    while (resolved.has(key) && resolved.get(key) !== key) {
      if (visited.has(key))
        throw new BookIdentityError({
          cause: new Error("Conflicting cached book identities"),
        });
      visited.add(key);
      key = resolved.get(key)!;
    }
    return key;
  };
  return withUserBookLock(userId, async (tx) => {
    await reconcile(tx, userId, canonical);
    return operation(tx, canonical, [...failures.keys()]);
  });
}

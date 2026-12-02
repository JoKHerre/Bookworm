import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, test } from "node:test";
import type { BookDetails } from "../../shared/books.ts";
import type { CollectionListResponse } from "../../shared/collections.ts";
import type { SavedBook } from "../../shared/library.ts";
import type { LibraryResponse } from "../../shared/library.ts";
import type {
  BookNoteResponse,
  BookNotesResponse,
} from "../../shared/notes.ts";
import {
  assertTestDatabaseUrl,
  createTestBookKey,
  eq,
  startTestServer,
} from "./test-utils.ts";

assertTestDatabaseUrl();

const [
  { db, pool },
  { users, savedBooks, collections, collectionBooks, bookRatings, bookNotes },
  { createSession, generateSessionToken },
  { createApp },
  { clearOpenLibraryCache },
  { withBookIdentity },
] = await Promise.all([
  import("../src/db/index.ts"),
  import("../src/db/schema.ts"),
  import("../src/db/session.ts"),
  import("../src/app.ts"),
  import("../src/services/openLibrary.ts"),
  import("../src/services/bookIdentity.ts"),
]);

const originalFetch = globalThis.fetch;
const userIds: number[] = [];
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  ({ baseUrl, close: closeServer } = await startTestServer(createApp()));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearOpenLibraryCache();
});

after(async () => {
  try {
    await closeServer();
  } finally {
    try {
      for (const id of userIds) await db.delete(users).where(eq(users.id, id));
    } finally {
      await pool.end();
    }
  }
});

// Start with an existing Finished book and membership, then make Open Library
// redirect its old key. Local API requests use originalFetch so only upstream
// requests are mocked; authentication, routing, and PostgreSQL remain real.
async function redirectedBookInFavorites(loadDetails = true) {
  const [user] = await db
    .insert(users)
    .values({
      email: `book-identity-${randomUUID()}@example.test`,
      passwordHash: "test-only-password-hash",
    })
    .returning();
  assert.ok(user);
  userIds.push(user.id);
  const token = generateSessionToken();
  await createSession(token, user.id);

  const oldKey = createTestBookKey();
  const currentKey = createTestBookKey();
  const [book] = await db
    .insert(savedBooks)
    .values({ userId: user.id, bookKey: oldKey, readingStatus: "finished" })
    .returning();
  const [favorites] = await db
    .insert(collections)
    .values({ userId: user.id, name: "Favorites" })
    .returning();
  assert.ok(book);
  assert.ok(favorites);
  await db.insert(collectionBooks).values({
    userId: user.id,
    collectionId: favorites.id,
    savedBookId: book.id,
  });

  const requested: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://openlibrary.org");
    requested.push(url.pathname);
    if (url.pathname === `${oldKey}.json`) {
      return Response.json({
        key: oldKey,
        type: { key: "/type/redirect" },
        location: currentKey,
      });
    }
    if (url.pathname === `${currentKey}.json`) {
      return Response.json({ key: currentKey, title: "Dune" });
    }
    throw new Error(`Unexpected upstream request: ${url}`);
  };

  // This is the details request that causes the frontend to navigate to the
  // replacement key. Verify that redirect resolution itself succeeds first.
  if (loadDetails) {
    const details = await originalFetch(
      `${baseUrl}/api/books/details?${new URLSearchParams({ key: oldKey, includeAuthors: "false" })}`,
    );
    assert.equal(details.status, 200);
    assert.equal(((await details.json()) as BookDetails).key, currentKey);
    assert.deepEqual(requested, [`${oldKey}.json`, `${currentKey}.json`]);
  }

  function request(path: string, init?: RequestInit) {
    return originalFetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Cookie: `session=${token}`,
        "Content-Type": "application/json",
      },
    });
  }

  return { user, book, favorites, oldKey, currentKey, request };
}

test("redirected book identity: the replacement key recognizes an existing collection membership", async () => {
  const { favorites, currentKey, request } = await redirectedBookInFavorites();
  const response = await request(
    `/api/collections?${new URLSearchParams({ bookKey: currentKey })}`,
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as CollectionListResponse;
  const collection = body.collections.find((item) => item.id === favorites.id);
  assert.ok(collection);
  assert.equal(collection.bookCount, 1);
  assert.equal(
    collection.containsBook,
    true,
    "Favorites should show Already added when the saved old key redirects to this key",
  );
});

test("redirected book identity: assigning the replacement key to the same collection rejects a duplicate", async () => {
  const { user, favorites, currentKey, request } =
    await redirectedBookInFavorites();
  const response = await request(`/api/collections/${favorites.id}/books`, {
    method: "POST",
    body: JSON.stringify({ bookKey: currentKey }),
  });
  // Check persisted state even when the status is wrong: a duplicate must not
  // silently create another saved book or another Favorites membership.
  const books = await db
    .select()
    .from(savedBooks)
    .where(eq(savedBooks.userId, user.id));
  const memberships = await db
    .select()
    .from(collectionBooks)
    .where(eq(collectionBooks.userId, user.id));
  assert.deepEqual(
    {
      status: response.status,
      savedBooks: books.length,
      memberships: memberships.length,
    },
    { status: 409, savedBooks: 1, memberships: 1 },
    "An alias of an already-added book must not create duplicate records",
  );
});

test("redirected book identity: assigning the replacement key to another collection preserves the saved book and Finished status", async () => {
  const { user, book, favorites, currentKey, request } =
    await redirectedBookInFavorites();
  const [school] = await db
    .insert(collections)
    .values({ userId: user.id, name: "School" })
    .returning();
  assert.ok(school);
  const response = await request(`/api/collections/${school.id}/books`, {
    method: "POST",
    body: JSON.stringify({ bookKey: currentKey }),
  });
  assert.equal(response.status, 201);
  const assigned = (await response.json()) as SavedBook;
  const books = await db
    .select()
    .from(savedBooks)
    .where(eq(savedBooks.userId, user.id));
  const memberships = await db
    .select({
      collectionId: collectionBooks.collectionId,
      savedBookId: collectionBooks.savedBookId,
    })
    .from(collectionBooks)
    .where(eq(collectionBooks.userId, user.id))
    .orderBy(collectionBooks.collectionId);

  // Do not require a particular stored key: a fix may normalize it. The user's
  // saved identity, reading status, creation date, and memberships must survive.
  assert.deepEqual(
    {
      id: assigned.id,
      readingStatus: assigned.readingStatus,
      createdAt: assigned.createdAt,
      savedBooks: books.length,
      memberships,
    },
    {
      id: book.id,
      readingStatus: "finished",
      createdAt: book.createdAt.toISOString(),
      savedBooks: 1,
      memberships: [
        { collectionId: favorites.id, savedBookId: book.id },
        { collectionId: school.id, savedBookId: book.id },
      ],
    },
    "Assigning a redirected book should reuse the existing saved record",
  );
});

test("redirected book identity: opening the current key directly finds historical membership", async () => {
  const { favorites, currentKey, request } =
    await redirectedBookInFavorites(false);
  const response = await request(
    `/api/collections?${new URLSearchParams({ bookKey: currentKey })}`,
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as CollectionListResponse;
  assert.equal(
    body.collections.find((item) => item.id === favorites.id)?.containsBook,
    true,
  );
});

test("redirected book identity: legacy duplicates merge memberships, progress, and the most recent rating for only the owning user", async () => {
  const { user, book, favorites, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  // Make the survivor/date policy independent of the test machine's clock.
  const createdAt = new Date("2020-01-01T00:00:00Z");
  await db
    .update(savedBooks)
    .set({ createdAt })
    .where(eq(savedBooks.id, book.id));
  const [duplicate] = await db
    .insert(savedBooks)
    .values({
      userId: user.id,
      bookKey: currentKey,
      readingStatus: "currently_reading",
    })
    .returning();
  const [school] = await db
    .insert(collections)
    .values({ userId: user.id, name: "School" })
    .returning();
  assert.ok(duplicate);
  assert.ok(school);
  await db.insert(collectionBooks).values([
    { userId: user.id, collectionId: favorites.id, savedBookId: duplicate.id },
    { userId: user.id, collectionId: school.id, savedBookId: duplicate.id },
  ]);
  await db.insert(bookRatings).values([
    {
      userId: user.id,
      bookKey: oldKey,
      rating: 5,
      updatedAt: new Date("2024-01-01"),
    },
    {
      userId: user.id,
      bookKey: currentKey,
      rating: 2,
      updatedAt: new Date("2023-01-01"),
    },
  ]);
  const [otherUser] = await db
    .insert(users)
    .values({
      email: `identity-other-${randomUUID()}@example.test`,
      passwordHash: "test-only",
    })
    .returning();
  assert.ok(otherUser);
  userIds.push(otherUser.id);
  const [otherBook] = await db
    .insert(savedBooks)
    .values({ userId: otherUser.id, bookKey: oldKey })
    .returning();
  assert.ok(otherBook);

  const response = await request("/api/library");
  assert.equal(response.status, 200);
  const body = (await response.json()) as { books: SavedBook[] };
  assert.deepEqual(body.books, [
    {
      id: book.id,
      bookKey: currentKey,
      readingStatus: "finished",
      createdAt: createdAt.toISOString(),
      noteCount: 0,
    },
  ]);
  const memberships = await db
    .select()
    .from(collectionBooks)
    .where(eq(collectionBooks.userId, user.id));
  assert.equal(memberships.length, 2);
  assert.ok(
    memberships.every((membership) => membership.savedBookId === book.id),
  );
  assert.deepEqual(
    memberships
      .map((membership) => membership.collectionId)
      .sort((a, b) => a - b),
    [favorites.id, school.id],
  );
  const rating = await request(
    `/api/ratings?${new URLSearchParams({ bookKey: oldKey })}`,
  );
  assert.equal(rating.status, 200);
  assert.deepEqual(await rating.json(), {
    ratings: [{ bookKey: currentKey, rating: 5 }],
  });
  const storedRatings = await db
    .select()
    .from(bookRatings)
    .where(eq(bookRatings.userId, user.id));
  assert.equal(storedRatings.length, 1);
  assert.equal(
    storedRatings[0]?.updatedAt.toISOString(),
    "2024-01-01T00:00:00.000Z",
  );
  assert.deepEqual(
    await db.select().from(savedBooks).where(eq(savedBooks.id, otherBook.id)),
    [otherBook],
  );
  // Re-running the same reconciliation is harmless.
  assert.deepEqual(await (await request("/api/library")).json(), body);
});

test("redirected book identity: concurrent alias saves and collection assignments create one saved record", async () => {
  const { user, book, favorites, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  await db.delete(savedBooks).where(eq(savedBooks.id, book.id));
  const [school] = await db
    .insert(collections)
    .values({ userId: user.id, name: "School" })
    .returning();
  assert.ok(school);
  const responses = await Promise.all([
    request(`/api/collections/${favorites.id}/books`, {
      method: "POST",
      body: JSON.stringify({ bookKey: oldKey }),
    }),
    request(`/api/collections/${school.id}/books`, {
      method: "POST",
      body: JSON.stringify({ bookKey: currentKey }),
    }),
    request("/api/library", {
      method: "POST",
      body: JSON.stringify({ bookKey: oldKey }),
    }),
  ]);
  assert.equal(responses[0]!.status, 201);
  assert.equal(responses[1]!.status, 201);
  assert.ok([201, 409].includes(responses[2]!.status));
  const stored = await db
    .select()
    .from(savedBooks)
    .where(eq(savedBooks.userId, user.id));
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.bookKey, currentKey);
  const memberships = await db
    .select()
    .from(collectionBooks)
    .where(eq(collectionBooks.userId, user.id));
  assert.equal(memberships.length, 2);
  assert.ok(
    memberships.every((membership) => membership.savedBookId === stored[0]?.id),
  );
});

test("redirected book identity: concurrent aliases in one collection retain duplicate-membership semantics", async () => {
  const { user, book, favorites, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  await db.delete(savedBooks).where(eq(savedBooks.id, book.id));
  const responses = await Promise.all(
    [oldKey, currentKey].map((bookKey) =>
      request(`/api/collections/${favorites.id}/books`, {
        method: "POST",
        body: JSON.stringify({ bookKey }),
      }),
    ),
  );
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [201, 409],
  );
  assert.equal(
    (await db.select().from(savedBooks).where(eq(savedBooks.userId, user.id)))
      .length,
    1,
  );
  assert.equal(
    (
      await db
        .select()
        .from(collectionBooks)
        .where(eq(collectionBooks.userId, user.id))
    ).length,
    1,
  );
});

test("redirected book identity: imports deduplicate aliases and ratings share their canonical key", async () => {
  const { user, book, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  await db.delete(savedBooks).where(eq(savedBooks.id, book.id));
  const imported = await request("/api/library/import", {
    method: "POST",
    body: JSON.stringify({ bookKeys: [oldKey, currentKey] }),
  });
  assert.equal(imported.status, 200);
  assert.deepEqual(await imported.json(), {
    added: [oldKey],
    alreadySaved: [currentKey],
  });
  const repeated = await request("/api/library/import", {
    method: "POST",
    body: JSON.stringify({ bookKeys: [oldKey, currentKey] }),
  });
  assert.deepEqual(await repeated.json(), {
    added: [],
    alreadySaved: [oldKey, currentKey],
  });
  const rated = await Promise.all(
    [oldKey, currentKey].map((bookKey, index) =>
      request("/api/ratings", {
        method: "PUT",
        body: JSON.stringify({ bookKey, rating: index + 3 }),
      }),
    ),
  );
  assert.ok(rated.every((response) => response.status === 200));
  const ratings = await db
    .select()
    .from(bookRatings)
    .where(eq(bookRatings.userId, user.id));
  assert.equal(ratings.length, 1);
  assert.equal(ratings[0]?.bookKey, currentKey);
  const lookup = await request(
    `/api/ratings?${new URLSearchParams({ bookKey: oldKey })}`,
  );
  assert.deepEqual(await lookup.json(), {
    ratings: [{ bookKey: currentKey, rating: ratings[0]!.rating }],
  });
});

test("redirected book identity: failed requested lookups cannot create records or discard historical data", async () => {
  const { user, book, favorites, currentKey, request } =
    await redirectedBookInFavorites(false);
  clearOpenLibraryCache();
  globalThis.fetch = async () => {
    throw new TypeError("Open Library offline");
  };
  const failed = await request(`/api/collections/${favorites.id}/books`, {
    method: "POST",
    body: JSON.stringify({ bookKey: currentKey }),
  });
  assert.equal(failed.status, 502);
  assert.deepEqual(
    await db.select().from(savedBooks).where(eq(savedBooks.userId, user.id)),
    [book],
  );
  assert.equal(
    (
      await db
        .select()
        .from(collectionBooks)
        .where(eq(collectionBooks.userId, user.id))
    ).length,
    1,
  );
  // Reading a library remains possible when an unrelated old work is missing.
  const library = await request("/api/library");
  assert.equal(library.status, 200);
  assert.deepEqual(await library.json(), {
    books: [
      {
        id: book.id,
        bookKey: book.bookKey,
        readingStatus: "finished",
        createdAt: book.createdAt.toISOString(),
        noteCount: 0,
      },
    ],
  });
});

test("redirected book identity: reconciliation rolls back when the requested action fails", async () => {
  const { user, book, favorites, currentKey } =
    await redirectedBookInFavorites(false);
  const [duplicate] = await db
    .insert(savedBooks)
    .values({ userId: user.id, bookKey: currentKey })
    .returning();
  assert.ok(duplicate);
  await db.insert(collectionBooks).values({
    userId: user.id,
    collectionId: favorites.id,
    savedBookId: duplicate.id,
  });
  const beforeBooks = await db
    .select()
    .from(savedBooks)
    .where(eq(savedBooks.userId, user.id))
    .orderBy(savedBooks.id);
  const beforeMemberships = await db
    .select()
    .from(collectionBooks)
    .where(eq(collectionBooks.userId, user.id))
    .orderBy(collectionBooks.savedBookId);
  const failure = new Error("The requested write failed");
  await assert.rejects(
    withBookIdentity(user.id, [currentKey], async (tx) => {
      const merged = await tx
        .select()
        .from(savedBooks)
        .where(eq(savedBooks.userId, user.id));
      assert.equal(merged.length, 1);
      assert.equal(merged[0]?.id, book.id);
      throw failure;
    }),
    (error: unknown) => error === failure,
  );
  assert.deepEqual(
    await db
      .select()
      .from(savedBooks)
      .where(eq(savedBooks.userId, user.id))
      .orderBy(savedBooks.id),
    beforeBooks,
  );
  assert.deepEqual(
    await db
      .select()
      .from(collectionBooks)
      .where(eq(collectionBooks.userId, user.id))
      .orderBy(collectionBooks.savedBookId),
    beforeMemberships,
  );
});

test("redirected book identity: reconciliation follows newer mappings beyond a cached old redirect", async () => {
  const { user, book, oldKey, currentKey, request } =
    await redirectedBookInFavorites();
  const [note] = await db
    .insert(bookNotes)
    .values({
      userId: user.id,
      bookKey: oldKey,
      content: "Follow a second merge",
    })
    .returning();
  assert.ok(note);
  // The old key is cached as pointing to currentKey. That work has since
  // merged again; a direct request discovers the newer mapping.
  const latestKey = createTestBookKey();
  globalThis.fetch = async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname === `${currentKey}.json`)
      return Response.json({
        key: currentKey,
        type: { key: "/type/redirect" },
        location: latestKey,
      });
    assert.equal(pathname, `${latestKey}.json`);
    return Response.json({ key: latestKey, title: "Dune" });
  };
  const response = await request("/api/library", {
    method: "POST",
    body: JSON.stringify({ bookKey: currentKey }),
  });
  assert.equal(response.status, 409);
  const books = await db
    .select()
    .from(savedBooks)
    .where(eq(savedBooks.userId, user.id));
  assert.equal(books.length, 1);
  assert.equal(books[0]?.id, book.id);
  assert.equal(books[0]?.bookKey, latestKey);
  const [storedNote] = await db
    .select()
    .from(bookNotes)
    .where(eq(bookNotes.id, note.id));
  assert.deepEqual(storedNote, { ...note, bookKey: latestKey });
});

test("redirected notes: library counts combine aliases without dropping private thoughts or changing metadata", async () => {
  const { user, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  await db.insert(savedBooks).values({ userId: user.id, bookKey: currentKey });
  const [other] = await db
    .insert(users)
    .values({
      email: `notes-other-${randomUUID()}@example.test`,
      passwordHash: "test-only",
    })
    .returning();
  assert.ok(other);
  userIds.push(other.id);
  const createdAt = new Date("2020-01-01T00:00:00Z");
  const updatedAt = new Date("2021-01-01T00:00:00Z");
  const original = await db
    .insert(bookNotes)
    .values([
      {
        userId: user.id,
        bookKey: oldKey,
        content: "Same thought",
        reference: " Page 1 ",
        createdAt,
        updatedAt,
      },
      {
        userId: user.id,
        bookKey: currentKey,
        content: "Same thought",
        reference: null,
        createdAt,
        updatedAt,
      },
      {
        userId: user.id,
        bookKey: oldKey,
        content: "Another thought",
        reference: "Chapter 2",
        createdAt,
        updatedAt,
      },
    ])
    .returning();
  const [privateNote] = await db
    .insert(bookNotes)
    .values({
      userId: other.id,
      bookKey: oldKey,
      content: "Another owner's note",
    })
    .returning();
  assert.ok(privateNote);

  const library = await request("/api/library");
  assert.equal(library.status, 200);
  const { books } = (await library.json()) as LibraryResponse;
  assert.equal(books.length, 1);
  assert.equal(books[0]!.bookKey, currentKey);
  assert.equal(books[0]!.noteCount, 3);
  assert.deepEqual(
    await db
      .select()
      .from(bookNotes)
      .where(eq(bookNotes.userId, user.id))
      .orderBy(bookNotes.id),
    original.map((note) => ({ ...note, bookKey: currentKey })),
  );
  assert.deepEqual(
    await db.select().from(bookNotes).where(eq(bookNotes.userId, other.id)),
    [privateNote],
  );
  const byOld = await request(
    `/api/notes?${new URLSearchParams({ bookKey: oldKey })}`,
  );
  const byCurrent = await request(
    `/api/notes?${new URLSearchParams({ bookKey: currentKey })}`,
  );
  assert.equal(byOld.status, 200);
  assert.equal(byCurrent.status, 200);
  const oldBody = (await byOld.json()) as BookNotesResponse;
  assert.deepEqual(oldBody, await byCurrent.json());
  assert.deepEqual(
    oldBody.notes.map((note) => note.id),
    original.map((note) => note.id).reverse(),
  );
  assert.ok(oldBody.notes.every((note) => note.bookKey === currentKey));
  // The backfill uses this same operation. Repeating it must be harmless.
  await withBookIdentity(user.id, [], async () => {});
  await withBookIdentity(user.id, [], async () => {});
  assert.deepEqual(
    await db
      .select()
      .from(bookNotes)
      .where(eq(bookNotes.userId, user.id))
      .orderBy(bookNotes.id),
    original.map((note) => ({ ...note, bookKey: currentKey })),
  );
});

test("redirected notes: unsaved works reconcile and CRUD keeps stable note IDs", async () => {
  const { user, book, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  await db.delete(savedBooks).where(eq(savedBooks.id, book.id));
  const [historical] = await db
    .insert(bookNotes)
    .values({
      userId: user.id,
      bookKey: oldKey,
      content: "Historical thought",
      reference: "Page 9",
    })
    .returning();
  assert.ok(historical);
  // A direct replacement URL must still discover notes stored only under the old key.
  const read = await request(
    `/api/notes?${new URLSearchParams({ bookKey: currentKey })}`,
  );
  const initial = (await read.json()) as BookNotesResponse;
  assert.equal(read.status, 200);
  assert.equal(initial.notes[0]?.id, historical.id);
  assert.equal(initial.notes[0]?.bookKey, currentKey);
  assert.equal(initial.notes[0]?.updatedAt, historical.updatedAt.toISOString());
  const created = await Promise.all(
    [oldKey, currentKey].map((bookKey) =>
      request("/api/notes", {
        method: "POST",
        body: JSON.stringify({ bookKey, content: "Repeated thought" }),
      }),
    ),
  );
  assert.ok(created.every((response) => response.status === 201));
  const createdNotes = await Promise.all(
    created.map(
      async (response) => (await response.json()) as BookNoteResponse,
    ),
  );
  assert.notEqual(createdNotes[0]!.id, createdNotes[1]!.id);
  assert.ok(createdNotes.every((note) => note.bookKey === currentKey));
  const emptyLibrary = await request("/api/library");
  assert.deepEqual(await emptyLibrary.json(), { books: [] });
  const edited = await request(`/api/notes/${historical.id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: "Revised thought", reference: null }),
  });
  const editedNote = (await edited.json()) as BookNoteResponse;
  assert.equal(edited.status, 200);
  assert.equal(editedNote.id, historical.id);
  assert.equal(editedNote.bookKey, currentKey);
  assert.equal(editedNote.reference, null);
  assert.equal(editedNote.createdAt, historical.createdAt.toISOString());
  const byId = await request(`/api/notes/${historical.id}`);
  assert.deepEqual(await byId.json(), editedNote);
  const removed = await request(`/api/notes/${historical.id}`, {
    method: "DELETE",
  });
  assert.equal(removed.status, 204);
  const save = await request("/api/library", {
    method: "POST",
    body: JSON.stringify({ bookKey: oldKey }),
  });
  assert.equal(save.status, 201);
  const { books } = (await (
    await request("/api/library")
  ).json()) as LibraryResponse;
  assert.equal(books[0]?.noteCount, 2);
});

test("redirected notes: failed lookups preserve existing notes and do not block ID-based editing or deletion", async () => {
  const { user, oldKey, currentKey, request } =
    await redirectedBookInFavorites(false);
  const [historical] = await db
    .insert(bookNotes)
    .values({
      userId: user.id,
      bookKey: oldKey,
      content: "Keep this thought",
    })
    .returning();
  assert.ok(historical);
  const worksFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (new URL(String(input)).pathname === `${oldKey}.json`)
      return new Response(null, { status: 503 });
    return worksFetch(input, init);
  };
  const failed = await request("/api/notes", {
    method: "POST",
    body: JSON.stringify({ bookKey: oldKey, content: "Do not guess identity" }),
  });
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "Internal server error" });
  assert.deepEqual(
    await db.select().from(bookNotes).where(eq(bookNotes.userId, user.id)),
    [historical],
  );
  const library = await request("/api/library");
  assert.equal(library.status, 200);
  assert.equal(
    ((await library.json()) as LibraryResponse).books[0]?.noteCount,
    1,
  );
  // An unavailable historical alias must not block a different requested key.
  const available = await request("/api/notes", {
    method: "POST",
    body: JSON.stringify({ bookKey: currentKey, content: "Available work" }),
  });
  assert.equal(available.status, 201);
  clearOpenLibraryCache();
  let lookups = 0;
  globalThis.fetch = async () => {
    lookups++;
    throw new Error("Upstream unavailable");
  };
  const edit = await request(`/api/notes/${historical.id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: "Edit works offline" }),
  });
  assert.equal(edit.status, 200);
  const removed = await request(`/api/notes/${historical.id}`, {
    method: "DELETE",
  });
  assert.equal(removed.status, 204);
  assert.equal(lookups, 0);
});

test("redirected notes: failed reconciliation actions roll back note key changes", async () => {
  const { user, oldKey, currentKey } = await redirectedBookInFavorites(false);
  const [historical] = await db
    .insert(bookNotes)
    .values({
      userId: user.id,
      bookKey: oldKey,
      content: "Keep metadata intact",
    })
    .returning();
  assert.ok(historical);
  const failure = new Error("Failed action");
  await assert.rejects(
    withBookIdentity(user.id, [currentKey], async (tx) => {
      const [reconciled] = await tx
        .select()
        .from(bookNotes)
        .where(eq(bookNotes.id, historical.id));
      assert.equal(reconciled?.bookKey, currentKey);
      throw failure;
    }),
    (error: unknown) => error === failure,
  );
  assert.deepEqual(
    await db.select().from(bookNotes).where(eq(bookNotes.id, historical.id)),
    [historical],
  );
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { BookNoteResponse } from "../../shared/notes.ts";
import type { BookNote } from "../src/db/schema.ts";
import {
  assertTestDatabaseUrl,
  createTestBookKey,
  eq,
  startTestServer,
  stubUnmergedWorks,
} from "./test-utils.ts";

assertTestDatabaseUrl();
const [
  { db, pool },
  { users, sessions, bookNotes, savedBooks, collections, collectionBooks },
  { createSession, generateSessionToken },
  { createApp },
] = await Promise.all([
  import("../src/db/index.ts"),
  import("../src/db/schema.ts"),
  import("../src/db/session.ts"),
  import("../src/app.ts"),
]);

const userIds: number[] = [];
let baseUrl: string;
let closeServer: (() => Promise<void>) | undefined;
let restoreFetch: () => void;
before(async () => {
  restoreFetch = stubUnmergedWorks();
  ({ baseUrl, close: closeServer } = await startTestServer(createApp()));
});
after(async () => {
  restoreFetch();
  try {
    await closeServer?.();
  } finally {
    try {
      for (const id of userIds) await db.delete(users).where(eq(users.id, id));
    } finally {
      await pool.end();
    }
  }
});

async function signedInUser() {
  const [user] = await db
    .insert(users)
    .values({
      email: `notes-${randomUUID()}@example.test`,
      passwordHash: "test-only-password-hash",
    })
    .returning();
  assert.ok(user);
  userIds.push(user.id);
  const token = generateSessionToken();
  const session = await createSession(token, user.id);
  return { ...user, token, sessionId: session.id };
}

async function seedNote(
  userId: number,
  values: Partial<typeof bookNotes.$inferInsert> = {},
) {
  const [note] = await db
    .insert(bookNotes)
    .values({
      userId,
      bookKey: createTestBookKey(),
      content: "A thought",
      ...values,
    })
    .returning();
  assert.ok(note);
  return note;
}

async function storedNotes(userId: number): Promise<BookNote[]> {
  return await db
    .select()
    .from(bookNotes)
    .where(eq(bookNotes.userId, userId))
    .orderBy(bookNotes.id);
}

function request(method: string, path = "", token?: string, body?: unknown) {
  const headers = new Headers();
  if (token) headers.set("cookie", `session=${token}`);
  const options: RequestInit = { method, headers };
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    options.body = JSON.stringify(body);
  }
  return fetch(`${baseUrl}/api/notes${path}`, options);
}

function publicNote(note: BookNote): BookNoteResponse {
  return {
    id: note.id,
    bookKey: note.bookKey,
    content: note.content,
    reference: note.reference,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  };
}

async function expectError(response: Response, status: number, error: string) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}

// Criteria 1, 4, 11: exact public shape, defaults, and library independence.
test("COL-08-T-2 creates a private note without saving the book", async () => {
  const user = await signedInUser();
  const bookKey = createTestBookKey();
  for (const extra of [{}, { reference: null }]) {
    const response = await request("POST", "", user.token, {
      bookKey,
      content: "My thought",
      ...extra,
    });
    assert.equal(response.status, 201);
    const result = (await response.json()) as BookNoteResponse;
    const rows = await storedNotes(user.id);
    const row = rows.find((note) => note.id === result.id);
    assert.ok(row);
    assert.deepEqual(result, publicNote(row));
    assert.ok(result.id > 0);
    assert.equal(result.reference, null);
    assert.equal(result.createdAt, result.updatedAt);
    assert.equal(row.userId, user.id);
  }
  assert.deepEqual(
    await db.select().from(savedBooks).where(eq(savedBooks.userId, user.id)),
    [],
  );
  assert.deepEqual(
    await db.select().from(collections).where(eq(collections.userId, user.id)),
    [],
  );
});

// Criterion 2.
test("COL-08-T-2 creates separate notes for repeated content", async () => {
  const first = await signedInUser();
  const second = await signedInUser();
  const body = { bookKey: createTestBookKey(), content: "Same thought" };
  const ids = [];
  for (const user of [first, first, second]) {
    const response = await request("POST", "", user.token, body);
    assert.equal(response.status, 201);
    ids.push(((await response.json()) as BookNoteResponse).id);
  }
  assert.equal(new Set(ids).size, 3);
  assert.equal((await storedNotes(first.id)).length, 2);
  assert.equal((await storedNotes(second.id)).length, 1);
});

// Criterion 3: explicit timestamps avoid sleeps and exercise the ID tie breaker.
test("COL-08-T-2 lists owned notes with exact book filtering and deterministic ordering", async () => {
  const user = await signedInUser();
  const other = await signedInUser();
  const bookKey = createTestBookKey();
  const older = await seedNote(user.id, {
    bookKey,
    updatedAt: new Date("2020-01-01Z"),
  });
  const newer = await seedNote(user.id, {
    bookKey,
    updatedAt: new Date("2021-01-01Z"),
  });
  const tied = await seedNote(user.id, { updatedAt: newer.updatedAt });
  await seedNote(other.id, { bookKey });
  const response = await request("GET", "", user.token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    notes: [tied, newer, older].map(publicNote),
  });
  const filtered = await request(
    "GET",
    `?bookKey=${encodeURIComponent(bookKey)}`,
    user.token,
  );
  assert.equal(filtered.status, 200);
  assert.deepEqual(await filtered.json(), {
    notes: [newer, older].map(publicNote),
  });
  const empty = await request(
    "GET",
    `?bookKey=${encodeURIComponent(createTestBookKey())}`,
    user.token,
  );
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { notes: [] });
  const emptyUser = await signedInUser();
  assert.deepEqual(await (await request("GET", "", emptyUser.token)).json(), {
    notes: [],
  });
});

// Criteria 1, 3, 4.
test("COL-08-T-2 reads a created note by ID", async () => {
  const user = await signedInUser();
  const created = await request("POST", "", user.token, {
    bookKey: createTestBookKey(),
    content: "My thought",
    reference: "Chapter 3",
  });
  assert.equal(created.status, 201);
  const note = (await created.json()) as BookNoteResponse;
  const response = await request("GET", `/${note.id}`, user.token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), note);
  assert.deepEqual(note, publicNote((await storedNotes(user.id))[0]!));
  assert.deepEqual(await (await request("GET", "", user.token)).json(), {
    notes: [note],
  });
});

// Criteria 5, 11.
test("COL-08-T-2 partially edits notes and refreshes their update time", async () => {
  const user = await signedInUser();
  const note = await seedNote(user.id, { reference: "Page 1" });
  let expected = publicNote(note);
  for (const changes of [
    { content: "Reconsidered" },
    { reference: "Chapter 3" },
    { content: "Both fields", reference: "Page 42" },
    { reference: null },
    { content: "Both fields" },
  ]) {
    const old = new Date("2000-01-01Z");
    await db
      .update(bookNotes)
      .set({ updatedAt: old })
      .where(eq(bookNotes.id, note.id));
    const startedAt = Date.now();
    const response = await request("PATCH", `/${note.id}`, user.token, changes);
    assert.equal(response.status, 200);
    const updated = (await response.json()) as BookNoteResponse;
    assert.ok(Date.parse(updated.updatedAt) >= startedAt);
    assert.ok(Date.parse(updated.updatedAt) <= Date.now());
    expected = { ...expected, ...changes, updatedAt: updated.updatedAt };
    assert.deepEqual(updated, expected);
    const [stored] = await storedNotes(user.id);
    assert.ok(stored);
    assert.equal(stored.userId, user.id);
    assert.deepEqual(publicNote(stored), expected);
    assert.deepEqual(
      await (await request("GET", `/${note.id}`, user.token)).json(),
      expected,
    );
  }
});

// Criterion 6: capture unrelated records before and after deletion.
test("COL-08-T-2 deletes only the requested note", async () => {
  const user = await signedInUser();
  const other = await signedInUser();
  const note = await seedNote(user.id);
  const sibling = await seedNote(user.id, { bookKey: note.bookKey });
  const foreign = await seedNote(other.id, { bookKey: note.bookKey });
  const [book] = await db
    .insert(savedBooks)
    .values({ userId: user.id, bookKey: note.bookKey })
    .returning();
  const [collection] = await db
    .insert(collections)
    .values({ userId: user.id, name: "Notes test" })
    .returning();
  assert.ok(book && collection);
  await db.insert(collectionBooks).values({
    userId: user.id,
    savedBookId: book.id,
    collectionId: collection.id,
  });
  const related = async () => ({
    user: await db.select().from(users).where(eq(users.id, user.id)),
    books: await db
      .select()
      .from(savedBooks)
      .where(eq(savedBooks.userId, user.id)),
    collections: await db
      .select()
      .from(collections)
      .where(eq(collections.userId, user.id)),
    memberships: await db
      .select()
      .from(collectionBooks)
      .where(eq(collectionBooks.userId, user.id)),
  });
  const before = await related();
  const response = await request("DELETE", `/${note.id}`, user.token);
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.deepEqual(await storedNotes(user.id), [sibling]);
  assert.deepEqual(await storedNotes(other.id), [foreign]);
  assert.deepEqual(await related(), before);
  for (const method of ["GET", "DELETE"]) {
    await expectError(
      await request(method, `/${note.id}`, user.token),
      404,
      "Note not found",
    );
  }
  assert.deepEqual(await (await request("GET", "", user.token)).json(), {
    notes: [publicNote(sibling)],
  });
});

// Criterion 7: auth precedes router-level validation on every endpoint.
test("COL-08-T-2 requires a valid session for every endpoint", async () => {
  const owner = await signedInUser();
  const note = await seedNote(owner.id);
  const before = await storedNotes(owner.id);
  const endpoints: [string, string, unknown?][] = [
    ["GET", ""],
    ["GET", `/${note.id}`],
    ["POST", "", { bookKey: note.bookKey, content: "New" }],
    ["PATCH", `/${note.id}`, { content: "Edit" }],
    ["DELETE", `/${note.id}`],
    ["GET", "?unknown=1"],
    ["GET", "/invalid"],
    ["PATCH", "/invalid", {}],
    ["DELETE", "/invalid"],
    ["POST", "", {}],
  ];
  for (const state of ["missing", "invalid", "expired"]) {
    for (const [method, path, body] of endpoints) {
      let token: string | undefined;
      if (state === "invalid") token = generateSessionToken();
      if (state === "expired") {
        token = generateSessionToken();
        const session = await createSession(token, owner.id);
        await db
          .update(sessions)
          .set({ expiresAt: new Date(0) })
          .where(eq(sessions.id, session.id));
      }
      await expectError(
        await request(method, path, token, body),
        401,
        "Not logged in",
      );
    }
  }
  assert.deepEqual(await storedNotes(owner.id), before);
});

// Criterion 8.
test("COL-08-T-2 hides other users notes and missing notes", async () => {
  const owner = await signedInUser();
  const other = await signedInUser();
  const note = await seedNote(owner.id);
  const missing = await seedNote(owner.id);
  await db.delete(bookNotes).where(eq(bookNotes.id, missing.id));
  const before = await storedNotes(owner.id);
  for (const id of [note.id, missing.id]) {
    for (const method of ["GET", "PATCH", "DELETE"]) {
      await expectError(
        await request(
          method,
          `/${id}`,
          other.token,
          method === "PATCH" ? { content: "Unauthorized edit" } : undefined,
        ),
        404,
        "Note not found",
      );
    }
  }
  assert.deepEqual(await storedNotes(owner.id), before);
  assert.deepEqual(await storedNotes(other.id), []);
});

// Criterion 9.
test("COL-08-T-2 rejects invalid IDs and list queries", async () => {
  const user = await signedInUser();
  const note = await seedNote(user.id);
  for (const id of [
    "0",
    "-1",
    "1.2",
    "1e2",
    "2147483648",
    "123abc",
    "NaN",
    "1\n",
    " 1",
    "1 ",
  ]) {
    for (const method of ["GET", "PATCH", "DELETE"]) {
      await expectError(
        await request(
          method,
          `/${encodeURIComponent(id)}`,
          user.token,
          method === "PATCH" ? { content: "Edit" } : undefined,
        ),
        400,
        "Invalid note ID",
      );
    }
  }
  for (const query of [
    "?unknown=x",
    "?bookKey=",
    "?bookKey=bad",
    "?bookKey=/books/OL1M",
    "?bookKey=/works/OL1W&bookKey=/works/OL2W",
    "?bookKey[x]=y",
    "?bookKey[]=x",
    "?bookKey=%2Fworks%2FOL1W%0A",
  ]) {
    await expectError(
      await request("GET", query, user.token),
      400,
      "Invalid book key",
    );
  }
  assert.deepEqual(await storedNotes(user.id), [note]);
});

// Criterion 10: every rejected body must preserve the stored row and timestamp.
test("COL-08-T-2 rejects invalid create and edit bodies without changing data", async () => {
  const user = await signedInUser();
  const note = await seedNote(user.id);
  const valid = { bookKey: note.bookKey, content: "Valid" };
  const badText = [null, 12, false, {}, [], "", " ", "\t\n\r\v\f", "x\0y"];
  const invalidCreate: unknown[] = [
    undefined,
    null,
    [],
    "text",
    {},
    { bookKey: note.bookKey },
    { content: "Text" },
  ];
  const invalidUpdate: unknown[] = [undefined, null, [], "text", {}];
  for (const value of [...badText, "x".repeat(10001), "😀".repeat(10001)]) {
    invalidCreate.push({ ...valid, content: value });
    invalidUpdate.push({ content: value });
  }
  for (const value of [
    ...badText.filter((value) => value !== null),
    "x".repeat(101),
    "😀".repeat(101),
  ]) {
    invalidCreate.push({ ...valid, reference: value });
    invalidUpdate.push({ reference: value });
  }
  for (const field of ["userId", "id", "createdAt", "updatedAt", "unknown"]) {
    invalidCreate.push({ ...valid, [field]: 1 });
    invalidUpdate.push({ content: "Valid", [field]: 1 });
  }
  invalidUpdate.push({ bookKey: note.bookKey });
  for (const bookKey of [
    null,
    1,
    [],
    {},
    "",
    "bad",
    "/books/OL1M",
    "/works/OLW",
    "/works/OL-1W",
    "/works/OL1w",
    " /works/OL1W",
    "/works/OL1W ",
    "/works/OL1W\n",
  ]) {
    invalidCreate.push({ ...valid, bookKey });
  }
  for (const [method, path, bodies] of [
    ["POST", "", invalidCreate],
    ["PATCH", `/${note.id}`, invalidUpdate],
  ] as const) {
    for (const body of bodies) {
      await expectError(
        await request(method, path, user.token, body),
        400,
        "Invalid note",
      );
      assert.deepEqual(await storedNotes(user.id), [note]);
    }
  }
});

// Criterion 11: a 10,000-emoji note is 20,000 UTF-16 code units, but is valid.
test("COL-08-T-2 round trips valid text at character boundaries", async () => {
  const user = await signedInUser();
  for (const [content, reference] of [
    ["A", "B"],
    ["x".repeat(10000), "y".repeat(100)],
    ["猫".repeat(10000), "猫".repeat(100)],
    ["😀".repeat(10000), "😀".repeat(100)],
    ["  <b>Thought</b>\n\tWhy?  ", " Page 42\nChapter 3 "],
  ] as const) {
    const response = await request("POST", "", user.token, {
      bookKey: createTestBookKey(),
      content,
      reference,
    });
    assert.equal(response.status, 201);
    const note = (await response.json()) as BookNoteResponse;
    assert.equal(note.content, content);
    assert.equal(note.reference, reference);
    const updated = await request("PATCH", `/${note.id}`, user.token, {
      content,
      reference,
    });
    assert.equal(updated.status, 200);
    const result = (await updated.json()) as BookNoteResponse;
    const detail = await (
      await request("GET", `/${note.id}`, user.token)
    ).json();
    assert.deepEqual(detail, result);
    assert.equal(result.content, content);
    assert.equal(result.reference, reference);
    const row = (await storedNotes(user.id)).find((row) => row.id === note.id);
    assert.ok(row);
    assert.deepEqual(result, publicNote(row));
  }
});

// Criterion 12: JSON parsing still happens before the notes router.
test("COL-08-T-2 preserves global JSON parser error responses", async () => {
  const user = await signedInUser();
  const note = await seedNote(user.id);
  for (const [method, path] of [
    ["POST", ""],
    ["PATCH", `/${note.id}`],
  ] as const) {
    for (const token of [undefined, user.token]) {
      for (const [body, status, message] of [
        ["{", 400, "Bad request"],
        [
          JSON.stringify({ content: "x".repeat(200000) }),
          413,
          "Payload Too Large",
        ],
      ] as const) {
        const headers = new Headers({ "content-type": "application/json" });
        if (token) headers.set("cookie", `session=${token}`);
        await expectError(
          await fetch(`${baseUrl}/api/notes${path}`, { method, headers, body }),
          status,
          message,
        );
        assert.deepEqual(await storedNotes(user.id), [note]);
      }
    }
  }
});

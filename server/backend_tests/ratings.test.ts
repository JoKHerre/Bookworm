import assert from "node:assert/strict";
import { after, before, test } from "node:test";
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
  { bookRatings, users },
  { createSession, generateSessionToken },
  { createApp },
] = await Promise.all([
  import("../src/db/index.ts"),
  import("../src/db/schema.ts"),
  import("../src/db/session.ts"),
  import("../src/app.ts"),
]);

// trackers
const createdUserIds = new Set<number>();
let emailCounter = 0;
let closeServer: () => Promise<void>;
let restoreFetch: () => void;
let baseUrl: string;

// insert a temporary user and session, then return the user's ID and session token
async function createSignedInUser() {
  emailCounter += 1;
  const email = `ratings-test-${process.pid}-${Date.now()}-${emailCounter}@example.test`;
  const [user] = await db
    .insert(users)
    .values({ email, passwordHash: "test-only-password-hash" })
    .returning({ id: users.id });

  assert.ok(user, "Expected PostgreSQL to create a test user");
  createdUserIds.add(user.id);

  const token = generateSessionToken();
  await createSession(token, user.id);
  return { id: user.id, token };
}

// send a PUT request to /api/ratings; include a session cookie if a token is provided
async function putRating(body: unknown, token?: string) {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("cookie", `session=${token}`);

  return fetch(`${baseUrl}/api/ratings`, {
    method: "PUT",
    headers,
    body: JSON.stringify(body) ?? "",
  });
}

// send a GET request to /api/ratings; include a session cookie if a token is provided
async function getRatings(token?: string, query = "") {
  const headers = new Headers();
  if (token) headers.set("cookie", `session=${token}`);
  return fetch(`${baseUrl}/api/ratings${query}`, { headers });
}

// return all rating rows for a given bookKey
async function rowsForBook(bookKey: string) {
  return db.select().from(bookRatings).where(eq(bookRatings.bookKey, bookKey));
}

before(async () => {
  restoreFetch = stubUnmergedWorks();
  ({ baseUrl, close: closeServer } = await startTestServer(createApp()));
});

after(async () => {
  restoreFetch();
  try {
    await closeServer();
  } finally {
    try {
      for (const userId of createdUserIds) {
        await db.delete(users).where(eq(users.id, userId));
      }
    } finally {
      await pool.end();
    }
  }
});

test("COL-04-T-3 rejects an unauthenticated rating", async () => {
  const bookKey = createTestBookKey();
  const response = await putRating({ bookKey, rating: 4 });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Not logged in" });
  assert.equal((await rowsForBook(bookKey)).length, 0);
});

test("COL-04-T-3 saves a new rating for the signed-in user", async () => {
  const user = await createSignedInUser();
  const bookKey = createTestBookKey();
  const response = await putRating({ bookKey, rating: 4 }, user.token);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { bookKey, rating: 4 });

  const rows = await rowsForBook(bookKey);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.userId, user.id);
  assert.equal(rows[0]?.rating, 4);
});

test("COL-04-T-3 updates an existing rating without a duplicate row", async () => {
  const user = await createSignedInUser();
  const bookKey = createTestBookKey();

  await putRating({ bookKey, rating: 2 }, user.token);
  const [original] = await rowsForBook(bookKey);
  assert.ok(original);

  await db
    .update(bookRatings)
    .set({ updatedAt: new Date(0) })
    .where(eq(bookRatings.id, original.id));

  const response = await putRating({ bookKey, rating: 5 }, user.token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { bookKey, rating: 5 });

  const rows = await rowsForBook(bookKey);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.id, original.id);
  assert.equal(rows[0]?.rating, 5);
  assert.deepEqual(rows[0]?.createdAt, original.createdAt);
  assert.ok(rows[0]!.updatedAt.getTime() > 0);
});

test("COL-04-T-3 rejects invalid ratings", async () => {
  const user = await createSignedInUser();
  const bookKey = createTestBookKey();

  for (const rating of [0, 6, -1, 2.5, "4", null, undefined]) {
    const response = await putRating({ bookKey, rating }, user.token);
    assert.equal(response.status, 400, `rating ${String(rating)}`);
    assert.deepEqual(await response.json(), { error: "Invalid rating" });
  }
  assert.equal((await rowsForBook(bookKey)).length, 0);
});

test("COL-04-T-3 rejects invalid book keys and extra fields", async () => {
  const user = await createSignedInUser();
  const other = await createSignedInUser();
  const bookKey = createTestBookKey();

  for (const body of [
    { rating: 3 },
    { bookKey: null, rating: 3 },
    { bookKey: "not-a-key", rating: 3 },
    { bookKey, rating: 3, userId: other.id },
  ]) {
    const response = await putRating(body, user.token);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "Invalid rating" });
  }
  assert.equal((await rowsForBook(bookKey)).length, 0);
});

test("COL-04-T-3 keeps ratings separate for different users", async () => {
  const first = await createSignedInUser();
  const second = await createSignedInUser();
  const bookKey = createTestBookKey();

  assert.equal(
    (await putRating({ bookKey, rating: 1 }, first.token)).status,
    200,
  );
  assert.equal(
    (await putRating({ bookKey, rating: 5 }, second.token)).status,
    200,
  );

  const rows = await rowsForBook(bookKey);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.userId === first.id)?.rating, 1);
  assert.equal(rows.find((row) => row.userId === second.id)?.rating, 5);
});

test("COL-04-T-4 rejects an unauthenticated ratings list", async () => {
  const response = await getRatings();

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Not logged in" });
});

test("COL-04-T-4 lists only the signed-in user's ratings", async () => {
  const first = await createSignedInUser();
  const second = await createSignedInUser();
  const emptyUser = await createSignedInUser();
  const firstBook = createTestBookKey();
  const secondBook = createTestBookKey();

  await putRating({ bookKey: firstBook, rating: 3 }, first.token);
  await putRating({ bookKey: secondBook, rating: 5 }, first.token);
  await putRating({ bookKey: firstBook, rating: 1 }, second.token);

  const response = await getRatings(first.token);
  assert.equal(response.status, 200);
  const { ratings } = (await response.json()) as {
    ratings: { bookKey: string; rating: number }[];
  };
  assert.deepEqual(
    ratings.sort((a, b) => a.rating - b.rating),
    [
      { bookKey: firstBook, rating: 3 },
      { bookKey: secondBook, rating: 5 },
    ],
  );

  const emptyResponse = await getRatings(emptyUser.token);
  assert.deepEqual(await emptyResponse.json(), { ratings: [] });
});

test("COL-04-T-4 lists an updated rating once with its latest value", async () => {
  const user = await createSignedInUser();
  const bookKey = createTestBookKey();

  await putRating({ bookKey, rating: 2 }, user.token);
  await putRating({ bookKey, rating: 4 }, user.token);

  const response = await getRatings(user.token);
  assert.deepEqual(await response.json(), {
    ratings: [{ bookKey, rating: 4 }],
  });
});

test("REF-01-T-2 returns only the requested book's rating", async () => {
  const user = await createSignedInUser();
  const [first, second] = [createTestBookKey(), createTestBookKey()];
  await putRating({ bookKey: first, rating: 2 }, user.token);
  await putRating({ bookKey: second, rating: 5 }, user.token);

  const response = await getRatings(
    user.token,
    `?bookKey=${encodeURIComponent(second)}`,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ratings: [{ bookKey: second, rating: 5 }],
  });

  const unrated = await getRatings(
    user.token,
    `?bookKey=${encodeURIComponent(createTestBookKey())}`,
  );
  assert.deepEqual(await unrated.json(), { ratings: [] });
});

test("REF-01-T-2 rejects an invalid bookKey filter", async () => {
  const user = await createSignedInUser();
  for (const query of [
    "?bookKey=OL1W",
    "?bookKey=/works/OL1W&bookKey=/works/OL2W",
    "?other=1",
  ]) {
    const response = await getRatings(user.token, query);
    assert.equal(response.status, 400, query);
    assert.deepEqual(await response.json(), { error: "Invalid book key" });
  }
});

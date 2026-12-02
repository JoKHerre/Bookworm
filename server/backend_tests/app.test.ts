import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { assertTestDatabaseUrl, startTestServer } from "./test-utils.ts";

assertTestDatabaseUrl();

const [{ db, pool }, { createApp }] = await Promise.all([
  import("../src/db/index.ts"),
  import("../src/app.ts"),
]);

let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  ({ baseUrl, close: closeServer } = await startTestServer(createApp()));
});

after(async () => {
  try {
    await closeServer();
  } finally {
    await pool.end();
  }
});

function postJson(body: string) {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

test("REF-01-T-2 malformed JSON is a bad request", async () => {
  const response = await postJson("{");
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Bad request" });
});

test("REF-01-T-2 an oversized body says so", async () => {
  const response = await postJson(
    JSON.stringify({ email: "x".repeat(200_000) }),
  );
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "Payload Too Large" });
});

test("sets security headers on API responses", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
});

test("returns JSON 404 for unknown API routes", async () => {
  const response = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Not found" });
});

test("GET /api/health checks DB connectivity and returns 500 JSON on failure", async (t) => {
  const ok = await fetch(`${baseUrl}/api/health`);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });

  t.mock.method(db, "execute", async () => {
    throw new Error("simulated database outage");
  });
  t.mock.method(console, "error", () => {});

  const failed = await fetch(`${baseUrl}/api/health`);
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "Internal server error" });
});

import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { createApp } from "../src/app.ts";
import { clearOpenLibraryCache } from "../src/services/openLibrary.ts";
import { startTestServer } from "./test-utils.ts";

const originalFetch = globalThis.fetch;
let closeServer: () => Promise<void>;
let baseUrl: string;
let upstreamRequests: URL[];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubOpenLibrary(respond: (url: URL) => Response | Promise<Response>) {
  upstreamRequests = [];
  clearOpenLibraryCache();
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://openlibrary.org");
    upstreamRequests.push(url);
    return respond(url);
  };
}

before(async () => {
  ({ baseUrl, close: closeServer } = await startTestServer(createApp()));
});

after(async () => {
  await closeServer();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearOpenLibraryCache();
});

// Dune with six authors, where OL2A fails to load
function stubSixAuthorWork() {
  stubOpenLibrary((url) => {
    if (url.pathname === "/works/OL1W.json") {
      return jsonResponse({
        key: "/works/OL1W",
        title: "Dune",
        description: { value: "Desert planet saga." },
        first_publish_date: "1965",
        covers: [-1, 0, 123, 456],
        subjects: ["Science fiction", "Dune (Imaginary place)"],
        authors: [
          { author: { key: "/authors/OL1A" } },
          { author: { key: "/authors/OL2A" } },
          { author: { key: "/authors/OL3A" } },
          { author: { key: "/authors/OL4A" } },
          { author: { key: "/authors/OL5A" } },
          { author: { key: "/authors/OL6A" } },
        ],
      });
    }
    if (url.pathname === "/authors/OL2A.json") {
      return new Response("down", { status: 500 });
    }
    const match = /^\/authors\/(OL\d+A)\.json$/.exec(url.pathname);
    if (match) {
      return jsonResponse({ name: `Author ${match[1]}` });
    }
    throw new Error(`Unexpected path: ${url.pathname}`);
  });
}

const getDune = () =>
  originalFetch(`${baseUrl}/api/books/details?key=/works/OL1W`);

test("GET /api/books/details returns the work with positive covers and tags", async () => {
  stubSixAuthorWork();
  const response = await getDune();
  assert.equal(response.status, 200);
  const body = (await response.json()) as Record<string, unknown>;
  assert.deepEqual(body, {
    key: "/works/OL1W",
    title: "Dune",
    authors: ["Author OL1A", "Author OL3A", "Author OL4A", "Author OL5A"],
    description: { value: "Desert planet saga." },
    first_publish_date: "1965",
    covers: [123, 456],
    subjects: ["Science fiction", "Dune (Imaginary place)"],
    tags: ["science fiction", "dune (imaginary place)"],
  });
});

test("GET /api/books/details looks up at most 5 authors and skips one that fails", async () => {
  stubSixAuthorWork();
  const body = (await (await getDune()).json()) as { authors: string[] };
  assert.equal(body.authors.includes("Author OL2A"), false);
  // 1 work + 5 authors (OL6A capped out)
  assert.equal(upstreamRequests.length, 6);
  assert.equal(
    upstreamRequests.some((u) => u.pathname === "/authors/OL6A.json"),
    false,
  );
});

test("GET /api/books/details caches the work and authors but retries a failed author", async () => {
  stubSixAuthorWork();
  await getDune();
  const second = await getDune();
  assert.equal(second.status, 200);
  assert.equal(upstreamRequests.length, 7);
  assert.equal(upstreamRequests[6]?.pathname, "/authors/OL2A.json");
});

test("GET /api/books/details with includeAuthors=false skips author requests and drops non-positive covers", async () => {
  stubOpenLibrary((url) => {
    assert.equal(url.pathname, "/works/OL2W.json");
    return jsonResponse({
      key: "/works/OL2W",
      title: "No Authors Fetched",
      covers: [-1, 0],
      authors: [{ author: { key: "/authors/OL9A" } }],
    });
  });

  const res = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL2W&includeAuthors=false`,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(body.authors, []);
  assert.equal("covers" in body, false);
  assert.equal(upstreamRequests.length, 1);
});

test("GET /api/books/details follows work redirects and returns 502 on redirect loops or key mismatch", async () => {
  stubOpenLibrary((url) => {
    if (url.pathname === "/works/OL10W.json") {
      return jsonResponse({
        type: { key: "/type/redirect" },
        location: "/works/OL11W",
      });
    }
    return jsonResponse({ key: "/works/OL11W", title: "Merged Work" });
  });

  const redirected = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL10W&includeAuthors=false`,
  );
  assert.equal(redirected.status, 200);
  assert.equal(
    ((await redirected.json()) as { key: string }).key,
    "/works/OL11W",
  );

  // Redirect loop (> 3 hops)
  stubOpenLibrary((url) =>
    jsonResponse({
      type: { key: "/type/redirect" },
      location: url.pathname.replace(".json", ""),
    }),
  );
  const loop = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL20W&includeAuthors=false`,
  );
  assert.equal(loop.status, 502);
  assert.deepEqual(await loop.json(), {
    error: "Unable to retrieve book details",
  });

  // Mismatched key
  stubOpenLibrary(() =>
    jsonResponse({ key: "/works/OL999W", title: "Wrong Key" }),
  );
  const mismatch = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL21W&includeAuthors=false`,
  );
  assert.equal(mismatch.status, 502);
});

test("GET /api/books/details validates key and maps 404 and 502", async () => {
  const invalid = await originalFetch(`${baseUrl}/api/books/details?key=bad`);
  assert.equal(invalid.status, 400);

  stubOpenLibrary(() => new Response("missing", { status: 404 }));
  const missing = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL404W`,
  );
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Book not found" });

  stubOpenLibrary(() => new Response("down", { status: 500 }));
  const failed = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL500W`,
  );
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), {
    error: "Unable to retrieve book details",
  });
});

test("GET /api/books/details follows merged author redirects and degrades gracefully on bad author redirects", async () => {
  stubOpenLibrary((url) => {
    if (url.pathname === "/works/OL30W.json") {
      return jsonResponse({
        key: "/works/OL30W",
        title: "Redirected Author Book",
        authors: [
          { author: { key: "/authors/OL100A" } },
          { author: { key: "/authors/OL200A" } },
        ],
      });
    }
    if (url.pathname === "/authors/OL100A.json") {
      return jsonResponse({
        type: { key: "/type/redirect" },
        location: "/authors/OL101A",
      });
    }
    if (url.pathname === "/authors/OL101A.json") {
      return jsonResponse({ name: "Canonical Author" });
    }
    if (url.pathname === "/authors/OL200A.json") {
      return jsonResponse({
        type: { key: "/type/redirect" },
        location: "/authors/OL200A",
      });
    }
    throw new Error(`Unexpected path: ${url.pathname}`);
  });

  const res = await originalFetch(
    `${baseUrl}/api/books/details?key=/works/OL30W`,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { authors: string[] };
  assert.deepEqual(body.authors, ["Canonical Author"]);
});

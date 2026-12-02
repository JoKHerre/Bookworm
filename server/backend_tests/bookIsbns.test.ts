import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { createApp } from "../src/app.ts";
import {
  getISBNsForWork,
  OpenLibraryError,
} from "../src/services/openLibrary.ts";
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

function stubEditions(respond: (url: URL) => Response | Promise<Response>) {
  upstreamRequests = [];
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
});

test("getISBNsForWork groups formats, filters language, deduplicates, sorts, and computes pagination", async () => {
  stubEditions(() =>
    jsonResponse({
      size: 10,
      entries: [
        {
          key: "/books/OL1M",
          languages: [{ key: "/languages/eng" }],
          physical_format: "  Trade   Paperback ",
          isbn_13: ["9780441172719", "9780441013593", "9780441172719"],
          isbn_10: ["0441172717"],
        },
        {
          key: "/books/OL2M",
          languages: [{ key: "/languages/eng" }],
          physical_format: "Kindle Edition",
          isbn_13: ["9781101658055"],
        },
        {
          key: "/books/OL3M",
          languages: [{ key: "/languages/eng" }],
          physical_format: "Audio CD",
          isbn_10: ["1234567890"],
        },
        {
          key: "/books/OL4M",
          languages: [{ key: "/languages/spa" }],
          physical_format: "Hardcover",
          isbn_13: ["9788497596824"],
        },
      ],
    }),
  );

  const engAll = await getISBNsForWork({
    key: "/works/OL1W",
    language: "eng",
    format: "all",
    offset: 0,
    limit: 5,
  });

  assert.deepEqual(engAll, {
    groups: {
      physical: {
        isbn_13: ["9780441013593", "9780441172719"],
        isbn_10: ["0441172717"],
      },
      ebook: {
        isbn_13: ["9781101658055"],
        isbn_10: [],
      },
      other: {
        isbn_13: [],
        isbn_10: ["1234567890"],
      },
    },
    pagination: {
      offset: 0,
      editionsChecked: 4,
      totalEditions: 10,
      nextOffset: 4,
    },
  });

  // With language=all and format=physical, Spanish hardcover is included and ebook/other excluded
  const allPhysical = await getISBNsForWork({
    key: "/works/OL1W",
    language: "all",
    format: "physical",
    offset: 6,
    limit: 4,
  });

  assert.deepEqual(allPhysical.groups, {
    physical: {
      isbn_13: ["9780441013593", "9780441172719", "9788497596824"],
      isbn_10: ["0441172717"],
    },
    ebook: { isbn_13: [], isbn_10: [] },
    other: { isbn_13: [], isbn_10: [] },
  });
  assert.equal(allPhysical.pagination.nextOffset, null);
});

test("getISBNsForWork rejects oversized edition pages with 502 OpenLibraryError", async () => {
  stubEditions(() =>
    jsonResponse({
      size: 5,
      entries: [{ key: "/books/OL1M" }, { key: "/books/OL2M" }],
    }),
  );

  await assert.rejects(
    getISBNsForWork({
      key: "/works/OL1W",
      language: "all",
      format: "all",
      offset: 0,
      limit: 1,
    }),
    (err: unknown) => err instanceof OpenLibraryError && err.status === 502,
  );
});

test("GET /api/books/isbns validates query and maps 200, 404, and 502", async () => {
  const invalid = await originalFetch(`${baseUrl}/api/books/isbns?key=bad`);
  assert.equal(invalid.status, 400);

  const badFormat = await originalFetch(
    `${baseUrl}/api/books/isbns?key=/works/OL1W&format=audiobook`,
  );
  assert.equal(badFormat.status, 400);

  stubEditions(() =>
    jsonResponse({
      size: 1,
      entries: [
        {
          key: "/books/OL1M",
          languages: [{ key: "/languages/eng" }],
          physical_format: "Hardcover",
          isbn_13: ["9780441172719"],
        },
      ],
    }),
  );

  const ok = await originalFetch(
    `${baseUrl}/api/books/isbns?key=/works/OL1W&limit=10`,
  );
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as {
    groups: { physical: { isbn_13: string[] } };
    pagination: { nextOffset: number | null };
  };
  assert.deepEqual(body.groups.physical.isbn_13, ["9780441172719"]);
  assert.equal(body.pagination.nextOffset, null);
  assert.equal(upstreamRequests[0]?.pathname, "/works/OL1W/editions.json");

  stubEditions(() => new Response("missing", { status: 404 }));
  const notFound = await originalFetch(
    `${baseUrl}/api/books/isbns?key=/works/OL404W`,
  );
  assert.equal(notFound.status, 404);
  assert.deepEqual(await notFound.json(), { error: "Book not found" });

  stubEditions(() => new Response("down", { status: 500 }));
  const failed = await originalFetch(
    `${baseUrl}/api/books/isbns?key=/works/OL500W`,
  );
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "Unable to retrieve ISBNs" });
});

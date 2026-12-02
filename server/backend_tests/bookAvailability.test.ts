import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { LIBRARY_CATALOG_SEARCH_URL } from "../../shared/availability.ts";
import { createApp } from "../src/app.ts";
import {
  checkBookAvailability,
  clearBookAvailabilityCache,
} from "../src/services/bookAvailability.ts";
import { startTestServer } from "./test-utils.ts";

const originalFetch = globalThis.fetch;
const CATALOG_ORIGIN = new URL(LIBRARY_CATALOG_SEARCH_URL).origin;
let closeServer: () => Promise<void>;
let baseUrl: string;

function htmlResponse(html: string, url: string, status = 200) {
  const response = new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function catalogZeroHits(url: URL) {
  return htmlResponse(
    '<!doctype html><html><body class="page-searchresults"><div class="Header">No titles found (0 hits)</div><div id="searchResults"></div></body></html>',
    url.toString(),
  );
}

function catalogMatchedTitle(bibid: string, title = "Dune") {
  return htmlResponse(
    `<!doctype html><html><body>
      <span class="nsm-long-item nsm-e35">${title}</span>
      <span class="nsm-long-item nsm-e18"><span class="nsm-browse-text">Herbert, Frank</span></span>
      <span class="nsm-long-item nsm-e7">2</span>
      <img class="c-title-detail-formats__img" src="/formats/book.png" alt="Book" />
      <div id="id-drawer-body-availability"></div>
    </body></html>`,
    `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=${bibid}&pos=1`,
  );
}

function catalogAvailabilityTable(url: URL) {
  return htmlResponse(
    '<table class="availability__table"><tbody><tr class="location"><td><a class="group">Downtown</a><span class="resultsdate">(1 of 2 available)</span></td></tr></tbody></table>',
    url.toString(),
  );
}

before(async () => {
  ({ baseUrl, close: closeServer } = await startTestServer(createApp()));
});

after(async () => {
  await closeServer();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearBookAvailabilityCache();
});

// one ebook, one unknown-format and one paperback edition; only the
// unknown-format ISBN matches in the catalog
function stubMixedEditions() {
  const triedIsbns: string[] = [];
  let editionRequests = 0;

  globalThis.fetch = async (input) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    if (url.origin === "https://openlibrary.org") {
      editionRequests += 1;
      return jsonResponse({
        size: 3,
        entries: [
          {
            key: "/books/OL1M",
            physical_format: "eBook",
            isbn_13: ["9780000000003"],
          },
          {
            key: "/books/OL2M",
            physical_format: "Unknown",
            isbn_13: ["9780000000002"],
          },
          {
            key: "/books/OL3M",
            physical_format: "Paperback",
            isbn_13: ["978-0-00-000001-1", "invalid-isbn"],
            isbn_10: ["0441172717"],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/searchresults.aspx")) {
      const term = url.searchParams.get("term")!;
      triedIsbns.push(term);
      if (term === "9780000000002") {
        return catalogMatchedTitle("101");
      }
      return catalogZeroHits(url);
    }
    if (url.pathname.endsWith("/components/ajaxavailability.aspx")) {
      return catalogAvailabilityTable(url);
    }
    throw new Error(`Unexpected URL: ${url.toString()}`);
  };
  return { triedIsbns, editionRequests: () => editionRequests };
}

test("checkBookAvailability tries physical, then other, then ebook ISBNs", async () => {
  const { triedIsbns } = stubMixedEditions();
  const result = await checkBookAvailability("/works/OL1W");
  assert.equal(result.status, "matched");
  assert.equal(result.availability.bibid, "101");
  // Physical ISBN-13, physical ISBN-10, then other ISBN-13 (which matched; ebook not tried)
  assert.deepEqual(triedIsbns, [
    "9780000000011",
    "0441172717",
    "9780000000002",
  ]);
});

test("checkBookAvailability caches matched results", async () => {
  const { triedIsbns, editionRequests } = stubMixedEditions();
  const first = await checkBookAvailability("/works/OL1W");
  const second = await checkBookAvailability("/works/OL1W");
  assert.deepEqual(second, first);
  assert.equal(editionRequests(), 1);
  assert.equal(triedIsbns.length, 3);
});

test("checkBookAvailability reports not_found with no_isbns and no_match across pages", async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "https://openlibrary.org") {
      return jsonResponse({
        size: 1,
        entries: [{ key: "/books/OL1M", physical_format: "Hardcover" }],
      });
    }
    throw new Error("Should not call catalog when no ISBNs exist");
  };

  assert.deepEqual(await checkBookAvailability("/works/OL10W"), {
    status: "not_found",
    availability: null,
    reason: "no_isbns",
  });

  // Paginated editions with ISBNs that all miss
  const offsets: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "https://openlibrary.org") {
      const offset = url.searchParams.get("offset") ?? "0";
      offsets.push(offset);
      if (offset === "0") {
        return jsonResponse({
          size: 2,
          entries: [
            {
              key: "/books/OL1M",
              physical_format: "Hardcover",
              isbn_13: ["9780000000011"],
            },
          ],
        });
      }
      return jsonResponse({
        size: 2,
        entries: [
          {
            key: "/books/OL2M",
            physical_format: "Hardcover",
            isbn_13: ["9780000000022"],
          },
        ],
      });
    }
    return catalogZeroHits(url);
  };

  assert.deepEqual(await checkBookAvailability("/works/OL11W"), {
    status: "not_found",
    availability: null,
    reason: "no_match",
  });
  assert.deepEqual(offsets, ["0", "1"]);
});

test("checkBookAvailability stops at 10 catalog lookups with incomplete and does not cache incomplete results", async () => {
  let editionFetches = 0;
  let catalogChecks = 0;

  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "https://openlibrary.org") {
      editionFetches += 1;
      const isbns = Array.from(
        { length: 12 },
        (_, i) => `97800000000${String(i).padStart(2, "0")}`,
      );
      return jsonResponse({
        size: 1,
        entries: [
          {
            key: "/books/OL1M",
            physical_format: "Paperback",
            isbn_13: isbns,
          },
        ],
      });
    }
    catalogChecks += 1;
    return catalogZeroHits(url);
  };

  const first = await checkBookAvailability("/works/OL20W");
  assert.deepEqual(first, {
    status: "incomplete",
    availability: null,
    reason: "isbn_limit",
  });
  assert.equal(catalogChecks, 10);
  assert.equal(editionFetches, 1);

  // Incomplete result was evicted, so a second call tries again
  const second = await checkBookAvailability("/works/OL20W");
  assert.equal(second.status, "incomplete");
  assert.equal(editionFetches, 2);
  assert.equal(catalogChecks, 20);
});

test("GET /api/books/availability validates key and maps 200, 404, and 502", async () => {
  const invalid = await originalFetch(
    `${baseUrl}/api/books/availability?key=bad`,
  );
  assert.equal(invalid.status, 400);

  globalThis.fetch = async () => new Response("missing", { status: 404 });
  const missing = await originalFetch(
    `${baseUrl}/api/books/availability?key=/works/OL404W`,
  );
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Book not found" });

  globalThis.fetch = async () => new Response("down", { status: 500 });
  const upstreamFail = await originalFetch(
    `${baseUrl}/api/books/availability?key=/works/OL500W`,
  );
  assert.equal(upstreamFail.status, 502);
  assert.deepEqual(await upstreamFail.json(), {
    error: "Could not check library availability",
  });

  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "https://openlibrary.org") {
      return jsonResponse({
        size: 1,
        entries: [
          {
            key: "/books/OL1M",
            physical_format: "Hardcover",
            isbn_13: ["9780441172719"],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/searchresults.aspx")) {
      return catalogMatchedTitle("202");
    }
    return catalogAvailabilityTable(url);
  };
  const ok = await originalFetch(
    `${baseUrl}/api/books/availability?key=/works/OL200W`,
  );
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as {
    status: string;
    availability: { bibid: string };
  };
  assert.equal(body.status, "matched");
  assert.equal(body.availability.bibid, "202");
});

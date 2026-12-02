import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { LIBRARY_CATALOG_SEARCH_URL } from "../../shared/availability.ts";
import { createApp } from "../src/app.ts";
import {
  checkIsbnAvailability,
  searchLibraryByTitle,
} from "../src/services/libraryCatalog.ts";
import { startTestServer } from "./test-utils.ts";

const originalFetch = globalThis.fetch;
const CATALOG_ORIGIN = new URL(LIBRARY_CATALOG_SEARCH_URL).origin;
let closeServer: () => Promise<void>;
let baseUrl: string;
let upstreamRequests: { url: URL; xhr: boolean }[];

function htmlResponse(html: string, url: string, status = 200) {
  const response = new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

function stubCatalog(
  respond: (url: URL, init?: RequestInit) => Response | Promise<Response>,
) {
  upstreamRequests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    const headers = new Headers(init?.headers);
    upstreamRequests.push({
      url,
      xhr: headers.get("x-requested-with") === "XMLHttpRequest",
    });
    return respond(url, init);
  };
}

function titlePageHtml({
  title = "Dune",
  author = "Herbert, Frank",
  format = "Book",
  total = "3",
  hasDrawer = true,
  pos,
}: {
  title?: string;
  author?: string;
  format?: string;
  total?: string;
  hasDrawer?: boolean;
  pos?: string;
} = {}) {
  return `<!doctype html><html><body>
    <span class="nsm-long-item nsm-e35">${title}</span>
    <span class="nsm-long-item nsm-e18"><span class="nsm-browse-text">${author}</span></span>
    <span class="nsm-long-item nsm-e7">${total}</span>
    ${format ? `<img class="c-title-detail-formats__img" src="/formats/book.png" alt="${format}" />` : ""}
    ${pos ? `<ul class="c-title-detail-actions__list" data-item-pos="${pos}"></ul>` : ""}
    ${hasDrawer ? '<div id="id-drawer-body-availability"></div>' : ""}
  </body></html>`;
}

function searchShellHtml(headerText = "Results") {
  return `<!doctype html><html><body class="page-searchresults">
    <div class="Header">${headerText}</div>
    <div id="searchResults"></div>
  </body></html>`;
}

function ajaxResultRow({
  href = "/polaris/search/title.aspx?cn=12345&pos=1",
  title = "Dune",
  author = "Herbert, Frank",
  format = "Book",
  hasAvailabilityLink = true,
  systemAvailability = "System Availability: 1 (of 2)",
}: {
  href?: string;
  title?: string;
  author?: string;
  format?: string;
  hasAvailabilityLink?: boolean;
  systemAvailability?: string;
} = {}) {
  return `<div class="content-module--search-result">
    <a class="nsm-brief-action-link" href="${href}">${title}</a>
    <div class="nsm-brief-primary-author-group"><span class="nsm-browse-text">${author}</span></div>
    ${format ? `<img class="c-title-detail-formats__img" src="/formats/book.png" alt="${format}" />` : ""}
    <span>${systemAvailability}</span>
    ${hasAvailabilityLink ? '<a href="components/ajaxavailability.aspx?pos=1">Check availability</a>' : ""}
  </div>`;
}

function availabilityTableHtml(rows: { branch: string; text: string }[]) {
  const trs = rows
    .map(
      ({ branch, text }) =>
        `<tr class="location"><td><a class="group">${branch}</a><span class="resultsdate">${text}</span></td></tr>`,
    )
    .join("");
  return `<table class="availability__table"><tbody>${trs}</tbody></table>`;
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

// ---------- checkIsbnAvailability ----------

test("checkIsbnAvailability rejects invalid ISBNs and pre-aborted signals without fetching", async () => {
  stubCatalog(() => {
    throw new Error("should not fetch");
  });

  await assert.rejects(
    checkIsbnAvailability("not-an-isbn"),
    /Provide a valid isbn/,
  );

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    checkIsbnAvailability("978-0-441-17271-9", controller.signal),
    {
      name: "AbortError",
    },
  );
  assert.equal(upstreamRequests.length, 0);
});

test("checkIsbnAvailability parses a direct title page redirect and branch counts", async () => {
  stubCatalog((url) => {
    if (url.pathname.endsWith("/searchresults.aspx")) {
      return htmlResponse(
        titlePageHtml({ pos: "2" }),
        `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=98765`,
      );
    }
    if (url.pathname.endsWith("/components/ajaxavailability.aspx")) {
      assert.equal(url.searchParams.get("fp"), "0");
      assert.equal(url.searchParams.get("bibid"), "98765");
      assert.equal(url.searchParams.get("pos"), "2");
      return htmlResponse(
        availabilityTableHtml([
          { branch: "Downtown", text: "(1 of 2 available)" },
          { branch: "Aptos", text: "(0 of 1 available)" },
        ]),
        url.toString(),
      );
    }
    throw new Error(`Unexpected URL: ${url.toString()}`);
  });

  const result = await checkIsbnAvailability("978-0-441-17271-9");
  assert.deepEqual(result, {
    bibid: "98765",
    title: "Dune",
    author: "Herbert, Frank",
    format: "Book",
    branches: {
      Downtown: { available: 1, total: 2 },
      Aptos: { available: 0, total: 1 },
    },
  });
  assert.equal(upstreamRequests[1]?.xhr, true);
});

test("checkIsbnAvailability parses search results, preferring Book format over other formats", async () => {
  stubCatalog((url) => {
    if (url.pathname.endsWith("/searchresults.aspx")) {
      return htmlResponse(searchShellHtml(), url.toString());
    }
    if (url.pathname.endsWith("/components/ajaxResults.aspx")) {
      return htmlResponse(
        [
          ajaxResultRow({
            href: "/polaris/search/title.aspx?cn=111&pos=1",
            title: "Dune (Audio)",
            format: "Audiobook",
          }),
          ajaxResultRow({
            href: "/polaris/search/title.aspx?cn=222&pos=2",
            title: "Dune",
            format: "Book",
          }),
        ].join(""),
        url.toString(),
      );
    }
    if (url.pathname.endsWith("/components/ajaxavailability.aspx")) {
      assert.equal(url.searchParams.get("fp"), "1");
      assert.equal(url.searchParams.get("bibid"), "222");
      assert.equal(url.searchParams.get("pos"), "2");
      return htmlResponse(
        availabilityTableHtml([
          { branch: "Capitola", text: "(2 of 3 available)" },
        ]),
        url.toString(),
      );
    }
    throw new Error(`Unexpected URL: ${url.toString()}`);
  });

  const result = await checkIsbnAvailability("9780441172719");
  assert.deepEqual(result, {
    bibid: "222",
    title: "Dune",
    author: "Herbert, Frank",
    format: "Book",
    branches: {
      Capitola: { available: 2, total: 3 },
    },
  });
});

test("checkIsbnAvailability returns null on zero hits", async () => {
  stubCatalog((url) =>
    htmlResponse(searchShellHtml("No titles found (0 hits)"), url.toString()),
  );

  assert.equal(await checkIsbnAvailability("9780441172719"), null);
  assert.equal(upstreamRequests.length, 1);
});

test("checkIsbnAvailability allows empty branches for ebooks and zero-copy items", async () => {
  stubCatalog(() =>
    htmlResponse(
      titlePageHtml({ format: "eBook", hasDrawer: false, pos: "1" }),
      `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=333&pos=1`,
    ),
  );
  const ebook = await checkIsbnAvailability("9780441172719");
  assert.deepEqual(ebook, {
    bibid: "333",
    title: "Dune",
    author: "Herbert, Frank",
    format: "eBook",
    branches: {},
  });

  stubCatalog(() =>
    htmlResponse(
      titlePageHtml({ format: "Book", total: "0", hasDrawer: false, pos: "1" }),
      `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=334&pos=1`,
    ),
  );
  const zeroCopies = await checkIsbnAvailability("9780441172719");
  assert.deepEqual(zeroCopies?.branches, {});
});

test("checkIsbnAvailability rejects a forbidden branch name", async () => {
  stubCatalog((url) => {
    if (url.pathname.endsWith("/searchresults.aspx")) {
      return htmlResponse(
        titlePageHtml(),
        `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=555&pos=1`,
      );
    }
    return htmlResponse(
      availabilityTableHtml([
        { branch: "__proto__", text: "(1 of 1 available)" },
      ]),
      url.toString(),
    );
  });
  await assert.rejects(
    checkIsbnAvailability("9780441172719"),
    /Unrecognized library catalog branch availability/,
  );
});

test("checkIsbnAvailability rejects an off-origin redirect", async () => {
  stubCatalog(() =>
    htmlResponse(
      "<html></html>",
      "https://evil.example/polaris/search/title.aspx?cn=1&pos=1",
    ),
  );
  await assert.rejects(
    checkIsbnAvailability("9780441172719"),
    /Unexpected library catalog redirect/,
  );
});

test("checkIsbnAvailability rejects a physical item without holdings", async () => {
  stubCatalog(() =>
    htmlResponse(
      titlePageHtml({ format: "Book", total: "2", hasDrawer: false }),
      `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=556&pos=1`,
    ),
  );
  await assert.rejects(
    checkIsbnAvailability("9780441172719"),
    /Unrecognized library catalog holdings information/,
  );
});

test("checkIsbnAvailability rejects an unrecognized search page", async () => {
  stubCatalog((url) =>
    htmlResponse("<html><body>Error</body></html>", url.toString()),
  );
  await assert.rejects(
    checkIsbnAvailability("9780441172719"),
    /Unrecognized library catalog search page/,
  );
});

test("checkIsbnAvailability rejects a non-OK catalog response", async () => {
  stubCatalog((url) => htmlResponse("down", url.toString(), 503));
  await assert.rejects(checkIsbnAvailability("9780441172719"), /HTTP 503/);
});

// ---------- searchLibraryByTitle & GET /api/books/library-search ----------

test("searchLibraryByTitle rejects a blank title", async () => {
  await assert.rejects(
    searchLibraryByTitle("   ", "book"),
    /Provide a title to search/,
  );
});

test("searchLibraryByTitle reads a direct title page redirect", async () => {
  stubCatalog(() =>
    htmlResponse(
      titlePageHtml({
        title: "Left Hand of Darkness",
        author: "Le Guin, Ursula",
      }),
      `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=444`,
    ),
  );
  const direct = await searchLibraryByTitle("Left Hand of Darkness", "ebook");
  assert.deepEqual(direct, [
    {
      bibid: "444",
      title: "Left Hand of Darkness",
      author: "Le Guin, Ursula",
      format: "Book",
    },
  ]);
  assert.equal(upstreamRequests[0]?.url.searchParams.get("limit"), "TOM=ebk");
});

test("searchLibraryByTitle returns no results for zero hits", async () => {
  stubCatalog((url) =>
    htmlResponse(searchShellHtml("No titles found (0 hits)"), url.toString()),
  );
  assert.deepEqual(await searchLibraryByTitle("No Match Book", "book"), []);
});

test("searchLibraryByTitle deduplicates, skips invalid rows, and caps at 5 results", async () => {
  stubCatalog((url) => {
    if (url.pathname.endsWith("/searchresults.aspx")) {
      assert.equal(url.searchParams.get("limit"), "TOM=bks");
      return htmlResponse(searchShellHtml(), url.toString());
    }
    return htmlResponse(
      [
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=1",
          title: "One",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=1",
          title: "One Dup",
        }),
        ajaxResultRow({
          href: "https://other.example/title.aspx?cn=99",
          title: "Off Origin",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=abc",
          title: "Bad Bibid",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=2",
          title: "Two",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=3",
          title: "Three",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=4",
          title: "Four",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=5",
          title: "Five",
        }),
        ajaxResultRow({
          href: "/polaris/search/title.aspx?cn=6",
          title: "Six",
        }),
      ].join(""),
      url.toString(),
    );
  });

  const results = await searchLibraryByTitle("Dune", "book");
  assert.deepEqual(
    results.map((r) => [r.bibid, r.title]),
    [
      ["1", "One"],
      ["2", "Two"],
      ["3", "Three"],
      ["4", "Four"],
      ["5", "Five"],
    ],
  );
});

test("GET /api/books/library-search validates query, returns results, and maps upstream errors to 502", async () => {
  const missingTitle = await originalFetch(
    `${baseUrl}/api/books/library-search`,
  );
  assert.equal(missingTitle.status, 400);

  const missingFormat = await originalFetch(
    `${baseUrl}/api/books/library-search?title=Dune`,
  );
  assert.equal(missingFormat.status, 400);

  const badFormat = await originalFetch(
    `${baseUrl}/api/books/library-search?title=Dune&format=audiobook`,
  );
  assert.equal(badFormat.status, 400);

  stubCatalog(() =>
    htmlResponse(
      titlePageHtml({ title: "Dune" }),
      `${CATALOG_ORIGIN}/polaris/search/title.aspx?cn=777`,
    ),
  );
  const ok = await originalFetch(
    `${baseUrl}/api/books/library-search?title=Dune&format=book`,
  );
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    results: [
      {
        bibid: "777",
        title: "Dune",
        author: "Herbert, Frank",
        format: "Book",
      },
    ],
  });
  assert.equal(upstreamRequests[0]?.url.searchParams.get("limit"), "TOM=bks");

  stubCatalog((url) => htmlResponse("error", url.toString(), 500));
  const failed = await originalFetch(
    `${baseUrl}/api/books/library-search?title=Dune&format=ebook`,
  );
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), {
    error: "Could not search the library catalog",
  });
});

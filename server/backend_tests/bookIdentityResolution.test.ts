import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ZodError } from "zod";
import {
  clearOpenLibraryCache,
  getBookDetails,
  OpenLibraryError,
  resolveBookKey,
} from "../src/services/openLibrary.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearOpenLibraryCache();
});

function redirect(from: string, to: string) {
  return { key: from, type: { key: "/type/redirect" }, location: to };
}

function stubWorks(works: Record<string, object>) {
  const requested: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://openlibrary.org");
    requested.push(url.pathname);
    const record = works[url.pathname.replace(/\.json$/, "")];
    return record ? Response.json(record) : Response.json({}, { status: 404 });
  };
  return requested;
}

test("book identity resolution returns an unchanged key without fetching authors or editions", async () => {
  const requested = stubWorks({
    "/works/OL1W": {
      key: "/works/OL1W",
      title: "Dune",
      authors: [{ author: { key: "/authors/OL1A" } }],
    },
  });

  assert.equal(await resolveBookKey("/works/OL1W"), "/works/OL1W");
  assert.deepEqual(requested, ["/works/OL1W.json"]);
});

test("book identity resolution follows a chain to its final work key", async () => {
  const requested = stubWorks({
    "/works/OL1W": redirect("/works/OL1W", "/works/OL2W"),
    "/works/OL2W": redirect("/works/OL2W", "/works/OL3W"),
    "/works/OL3W": { key: "/works/OL3W", title: "Dune" },
  });

  assert.equal(await resolveBookKey("/works/OL1W"), "/works/OL3W");
  assert.deepEqual(requested, [
    "/works/OL1W.json",
    "/works/OL2W.json",
    "/works/OL3W.json",
  ]);
});

test("book identity resolution shares cached work requests with concurrent callers and book details", async () => {
  const requested = stubWorks({
    "/works/OL1W": redirect("/works/OL1W", "/works/OL2W"),
    "/works/OL2W": { key: "/works/OL2W", title: "Dune" },
  });

  const [first, second, details] = await Promise.all([
    resolveBookKey("/works/OL1W"),
    resolveBookKey("/works/OL1W"),
    getBookDetails("/works/OL1W", false),
  ]);
  assert.equal(first, "/works/OL2W");
  assert.equal(second, first);
  assert.equal(details.key, first);
  assert.equal(await resolveBookKey("/works/OL1W"), first);
  assert.deepEqual(requested, ["/works/OL1W.json", "/works/OL2W.json"]);
});

test("book identity resolution rejects invalid input before requesting Open Library", async () => {
  const requested = stubWorks({});
  await assert.rejects(resolveBookKey("/authors/OL1A"), ZodError);
  assert.deepEqual(requested, []);
});

test("book identity resolution rejects an invalid redirect destination", async () => {
  const requested = stubWorks({
    "/works/OL1W": redirect("/works/OL1W", "/authors/OL1A"),
  });
  await assert.rejects(resolveBookKey("/works/OL1W"), ZodError);
  assert.deepEqual(requested, ["/works/OL1W.json"]);
});

test("book identity resolution rejects a malformed final work key", async () => {
  stubWorks({ "/works/OL1W": { key: "/authors/OL1A", title: "Dune" } });
  await assert.rejects(resolveBookKey("/works/OL1W"), {
    name: "OpenLibraryError",
    status: 502,
    message: "Unexpected work key",
  });
});

test("book identity resolution stops redirect loops instead of returning an unresolved key", async () => {
  stubWorks({
    "/works/OL1W": redirect("/works/OL1W", "/works/OL2W"),
    "/works/OL2W": redirect("/works/OL2W", "/works/OL1W"),
  });
  await assert.rejects(resolveBookKey("/works/OL1W"), {
    name: "OpenLibraryError",
    status: 502,
    message: "Too many redirects from /works/OL1W",
  });
});

test("book identity resolution propagates missing-work errors and retries after a failed load", async () => {
  stubWorks({});
  await assert.rejects(resolveBookKey("/works/OL1W"), (error: unknown) => {
    return error instanceof OpenLibraryError && error.status === 404;
  });

  const requested = stubWorks({
    "/works/OL1W": { key: "/works/OL1W", title: "Dune" },
  });
  assert.equal(await resolveBookKey("/works/OL1W"), "/works/OL1W");
  assert.deepEqual(requested, ["/works/OL1W.json"]);
});

test("book identity resolution propagates network failures", async () => {
  const failure = new TypeError("offline");
  globalThis.fetch = async () => {
    throw failure;
  };
  await assert.rejects(resolveBookKey("/works/OL1W"), (error: unknown) => {
    return error === failure;
  });
});

test("book identity resolution respects cancellation before making a request", async () => {
  const requested = stubWorks({});
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(resolveBookKey("/works/OL1W", controller.signal), {
    name: "AbortError",
  });
  assert.deepEqual(requested, []);
});

import { describe, expect, test } from "vitest";
import {
  BOOK_GENRES,
  ISBN_EDITIONS_PAGE_SIZE,
  MAX_RECOMMENDATIONS,
  MAX_SEARCH_PAGE,
  SIMILAR_BOOKS_LIMIT,
  bookISBNs,
  bookISBNsQuery,
  bookSearchQuery,
  bookSuggestionsQuery,
  openLibraryWorkKey,
  recommendationsResponse,
  similarBooksResponse,
} from "./books.ts";

describe("openLibraryWorkKey", () => {
  test("accepts canonical work keys and rejects malformed keys", () => {
    expect(openLibraryWorkKey.safeParse("/works/OL1W").success).toBe(true);
    expect(openLibraryWorkKey.safeParse("/works/OL987654W").success).toBe(true);
    for (const bad of [
      "",
      "OL1W",
      "/books/OL1M",
      "/works/OL1A",
      "/works/OLW",
      "/works/OL1W/extra",
    ]) {
      expect(openLibraryWorkKey.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("bookSearchQuery", () => {
  test("applies defaults and validates bounds", () => {
    expect(bookSearchQuery.parse({ q: "  Dune  " })).toStrictEqual({
      q: "Dune",
      genre: [],
      excludeGenre: [],
      excludeWarning: [],
      language: "",
      year: "",
    });
    expect(bookSearchQuery.parse({ q: "Dune", page: "2" }).page).toBe(2);
    expect(bookSearchQuery.safeParse({ q: "a".repeat(301) }).success).toBe(
      false,
    );
    expect(bookSearchQuery.safeParse({ q: "Dune", page: 0 }).success).toBe(
      false,
    );
    expect(
      bookSearchQuery.safeParse({ q: "Dune", page: MAX_SEARCH_PAGE + 1 })
        .success,
    ).toBe(false);
    expect(
      bookSearchQuery.safeParse({
        q: "Dune",
        genre: [...BOOK_GENRES, "Fantasy"],
      }).success,
    ).toBe(false);
  });
});

describe("bookSuggestionsQuery", () => {
  test("rejects short queries, single stop words, and overly long queries", () => {
    expect(bookSuggestionsQuery.safeParse({ q: "ab" }).success).toBe(false);
    expect(bookSuggestionsQuery.safeParse({ q: "about" }).success).toBe(false);
    expect(bookSuggestionsQuery.safeParse({ q: "about time" }).success).toBe(
      true,
    );
    expect(bookSuggestionsQuery.safeParse({ q: "a".repeat(301) }).success).toBe(
      false,
    );
  });
});

describe("bookISBNsQuery and bookISBNs pagination invariants", () => {
  test("coerces pagination parameters and applies defaults", () => {
    expect(bookISBNsQuery.parse({ key: "/works/OL1W" })).toStrictEqual({
      key: "/works/OL1W",
      language: "eng",
      format: "all",
      offset: 0,
      limit: ISBN_EDITIONS_PAGE_SIZE,
    });
    expect(
      bookISBNsQuery.safeParse({ key: "/works/OL1W", offset: "-1" }).success,
    ).toBe(false);
    expect(
      bookISBNsQuery.safeParse({ key: "/works/OL1W", limit: "0" }).success,
    ).toBe(false);
    expect(
      bookISBNsQuery.safeParse({
        key: "/works/OL1W",
        limit: String(ISBN_EDITIONS_PAGE_SIZE + 1),
      }).success,
    ).toBe(false);
  });

  test("enforces pagination invariants on bookISBNs", () => {
    const emptyGroups = {
      physical: { isbn_13: [], isbn_10: [] },
      ebook: { isbn_13: [], isbn_10: [] },
      other: { isbn_13: [], isbn_10: [] },
    };
    expect(
      bookISBNs.safeParse({
        groups: emptyGroups,
        pagination: {
          offset: 0,
          editionsChecked: 10,
          totalEditions: 25,
          nextOffset: 10,
        },
      }).success,
    ).toBe(true);
    expect(
      bookISBNs.safeParse({
        groups: emptyGroups,
        pagination: {
          offset: 0,
          editionsChecked: 0,
          totalEditions: 0,
          nextOffset: null,
        },
      }).success,
    ).toBe(true);
    // inconsistent nextOffset when more editions exist
    expect(
      bookISBNs.safeParse({
        groups: emptyGroups,
        pagination: {
          offset: 0,
          editionsChecked: 10,
          totalEditions: 25,
          nextOffset: null,
        },
      }).success,
    ).toBe(false);
    // editionsChecked === 0 when offset < totalEditions
    expect(
      bookISBNs.safeParse({
        groups: emptyGroups,
        pagination: {
          offset: 0,
          editionsChecked: 0,
          totalEditions: 5,
          nextOffset: null,
        },
      }).success,
    ).toBe(false);
  });
});

describe("similarBooksResponse and recommendationsResponse limits", () => {
  const makeBook = (i: number) => ({
    key: `/works/OL${i}W`,
    title: `Book ${i}`,
  });

  test("enforces maximum list sizes", () => {
    expect(
      similarBooksResponse.safeParse({
        books: Array.from({ length: SIMILAR_BOOKS_LIMIT }, (_, i) =>
          makeBook(i + 1),
        ),
      }).success,
    ).toBe(true);
    expect(
      similarBooksResponse.safeParse({
        books: Array.from({ length: SIMILAR_BOOKS_LIMIT + 1 }, (_, i) =>
          makeBook(i + 1),
        ),
      }).success,
    ).toBe(false);
    expect(
      recommendationsResponse.safeParse({
        books: Array.from({ length: MAX_RECOMMENDATIONS + 1 }, (_, i) =>
          makeBook(i + 1),
        ),
      }).success,
    ).toBe(false);
  });
});

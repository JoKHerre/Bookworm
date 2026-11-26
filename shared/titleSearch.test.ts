import { describe, expect, test } from "vitest";
import {
  titleSearchQuery,
  titleSearchResponse,
  titleSearchResult,
} from "./titleSearch.ts";

describe("titleSearch schemas", () => {
  test("validates titleSearchQuery format, trim, and max length", () => {
    expect(
      titleSearchQuery.parse({ title: "  Dune  ", format: "book" }),
    ).toStrictEqual({
      title: "Dune",
      format: "book",
    });
    expect(
      titleSearchQuery.parse({ title: "Dune", format: "ebook" }),
    ).toStrictEqual({ title: "Dune", format: "ebook" });
    expect(titleSearchQuery.safeParse({ title: "Dune" }).success).toBe(false);
    expect(
      titleSearchQuery.safeParse({ title: "   ", format: "book" }).success,
    ).toBe(false);
    expect(
      titleSearchQuery.safeParse({ title: "a".repeat(201), format: "book" })
        .success,
    ).toBe(false);
    expect(
      titleSearchQuery.safeParse({ title: "Dune", format: "audio" }).success,
    ).toBe(false);
  });

  test("validates titleSearchResult and titleSearchResponse", () => {
    const valid = { bibid: "99", title: "Dune", author: "Frank Herbert" };
    expect(titleSearchResult.parse(valid)).toStrictEqual(valid);
    expect(titleSearchResponse.safeParse({ results: [valid] }).success).toBe(
      true,
    );
    expect(
      titleSearchResult.safeParse({ bibid: "bad", title: "Dune" }).success,
    ).toBe(false);
    expect(
      titleSearchResult.safeParse({ bibid: "99", title: "" }).success,
    ).toBe(false);
  });
});

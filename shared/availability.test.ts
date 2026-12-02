import { describe, expect, test } from "vitest";
import {
  availability,
  availabilityResponse,
  libraryCatalogRecordUrl,
} from "./availability.ts";

describe("libraryCatalogRecordUrl", () => {
  test("builds a Polaris title URL for a bibid", () => {
    expect(libraryCatalogRecordUrl("12345")).toBe(
      "https://catalog.santacruzpl.org/polaris/search/title.aspx?ctx=1.1033.0.0.1&pos=1&cn=12345",
    );
  });
});

describe("availability schemas", () => {
  test("validates matched, not_found, and incomplete responses", () => {
    const record = {
      bibid: "42",
      title: "Dune",
      author: "Frank Herbert",
      format: "Book",
      branches: { Downtown: { available: 1, total: 2 } },
    };
    expect(availability.parse(record)).toStrictEqual(record);
    expect(
      availabilityResponse.safeParse({
        status: "matched",
        availability: record,
      }).success,
    ).toBe(true);
    expect(
      availabilityResponse.safeParse({
        status: "not_found",
        availability: null,
        reason: "no_isbns",
      }).success,
    ).toBe(true);
    expect(
      availabilityResponse.safeParse({
        status: "incomplete",
        availability: null,
        reason: "deadline",
      }).success,
    ).toBe(true);
    expect(
      availabilityResponse.safeParse({
        status: "matched",
        availability: null,
      }).success,
    ).toBe(false);
    expect(availability.safeParse({ ...record, bibid: "abc" }).success).toBe(
      false,
    );
  });
});

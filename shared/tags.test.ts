import { expect, test } from "vitest";
import { filterByTags, libraryTags, toTags } from "./tags.ts";

const books = [
  { id: 1, details: { tags: ["fantasy", "magic"] } },
  { id: 2, details: { tags: ["history"] } },
  { id: 3, details: null },
  { id: 4, details: { tags: ["magic", "adventure"] } },
  { id: 5, details: undefined },
];

test("COL-06-T-3 lists sorted unique library tags", () => {
  expect(libraryTags(books)).toStrictEqual([
    "adventure",
    "fantasy",
    "history",
    "magic",
  ]);
});

test("COL-06-T-3 filters books by one tag", () => {
  expect(filterByTags(books, ["magic"]).map((book) => book.id)).toStrictEqual([
    1, 4,
  ]);
});

test("COL-06-T-4 requires every selected tag", () => {
  expect(
    filterByTags(books, ["fantasy", "magic"]).map((book) => book.id),
  ).toStrictEqual([1]);
});

test("COL-06-T-4 empty selection returns every book", () => {
  expect(filterByTags(books, [])).toStrictEqual(books);
});

test("COL-06-T-4 books without details never match a selection", () => {
  const matched = filterByTags(books, ["magic"]);
  expect(matched.some((book) => book.id === 3 || book.id === 5)).toBe(false);
});

test("COL-06-T-4 a combination with no common book returns nothing", () => {
  expect(filterByTags(books, ["history", "magic"])).toStrictEqual([]);
});

test("toTags normalizes, filters colon and >40 char subjects, deduplicates, and caps at 10", () => {
  expect(toTags(undefined)).toStrictEqual([]);
  expect(
    toTags([
      "  Science   Fiction ",
      "science fiction",
      "nyt:hardcover-fiction=2024",
      "a".repeat(40),
      "b".repeat(41),
      "   ",
    ]),
  ).toStrictEqual(["science fiction", "a".repeat(40)]);
  expect(toTags(Array.from({ length: 15 }, (_, i) => `tag-${i}`))).toHaveLength(
    10,
  );
});

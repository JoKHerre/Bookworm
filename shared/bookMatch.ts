// When an imported row counts as a match for an Open Library book.
//
// Lookup order for a row:
// 1. A valid book_key is used as is.
// 2. A row with an ISBN takes the work of the first Open Library result for
//    that ISBN.
// 3. Otherwise, or if the ISBN finds nothing, the title and author search
//    results are matched with matchTitle.

import z from "zod";
import { bookSearchResult, type BookSearchResult } from "./books.ts";
import { MAX_AUTHOR_LENGTH, MAX_TITLE_LENGTH } from "./csvImport.ts";
import { hasValidIsbnChecksum } from "./isbn.ts";

export const MATCH_MAX_CANDIDATES = 5;
// A title-only row goes to the book with the most editions when it has at
// least this many, and this many times more than any book by another author.
export const MATCH_MIN_EDITIONS = 10;
export const MATCH_EDITION_RATIO = 5;
export const IMPORT_MATCH_BATCH_SIZE = 6;

// POST /api/books/match. Rows with a book_key are not sent.
export const matchImportRequest = z
  .object({
    rows: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
            author: z.string().trim().max(MAX_AUTHOR_LENGTH),
            isbn: z
              .string()
              .refine((isbn) => isbn === "" || hasValidIsbnChecksum(isbn)),
          })
          .strict(),
      )
      .min(1)
      .max(IMPORT_MATCH_BATCH_SIZE),
  })
  .strict();

export type MatchImportRow = z.infer<typeof matchImportRequest>["rows"][number];

export const importMatch = z.discriminatedUnion("status", [
  z.object({ status: z.literal("matched"), book: bookSearchResult }),
  z.object({
    status: z.literal("ambiguous"),
    candidates: z.array(bookSearchResult),
  }),
  z.object({ status: z.literal("none") }),
  // Open Library failed for this row
  z.object({ status: z.literal("failed") }),
]);

export type ImportMatch = z.infer<typeof importMatch>;

export const matchImportResponse = z.object({
  results: z.array(importMatch),
});

export type MatchImportResponse = z.infer<typeof matchImportResponse>;

export type TitleMatch =
  | { status: "matched"; book: BookSearchResult }
  | { status: "ambiguous"; candidates: BookSearchResult[] }
  | { status: "none" };

function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function normalizeTitle(title: string): string {
  return normalize(title).replace(/^(the|a|an) /, "");
}

export function titlesMatch(rowTitle: string, candidateTitle: string): boolean {
  const row = normalizeTitle(rowTitle);
  if (!row) return false;
  if (row === normalizeTitle(candidateTitle)) return true;

  const rowMain = normalizeTitle(rowTitle.split(":")[0]!);
  return (
    rowMain !== "" && rowMain === normalizeTitle(candidateTitle.split(":")[0]!)
  );
}

function normalizeAuthor(name: string): string {
  const parts = name.split(",");
  return normalize(parts.length === 2 ? `${parts[1]} ${parts[0]}` : name);
}

const GENERATIONAL_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

function authorTokens(name: string): string[] {
  const tokens = name.split(" ").filter(Boolean);
  while (
    tokens.length > 1 &&
    GENERATIONAL_SUFFIXES.has(tokens[tokens.length - 1]!)
  ) {
    tokens.pop();
  }
  return tokens;
}

function surname(name: string): string {
  const tokens = authorTokens(name);
  return tokens[tokens.length - 1] ?? "";
}

function tokenMatches(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

// Primary given names must match by prefix/initial (so "F." and "Herman" match
// "Frank" and "Hermann", while "John A. Smith" doesn't match "Mary A. Smith").
// Also allow an initial-first name like "F. Scott Fitzgerald" to match "Scott Fitzgerald".
function givenNamesCompatible(row: string, candidate: string): boolean {
  const rowGiven = authorTokens(row).slice(0, -1);
  const candGiven = authorTokens(candidate).slice(0, -1);
  const [r0, r1] = rowGiven;
  const [c0, c1] = candGiven;
  if (!r0 || !c0) return true;
  if (tokenMatches(r0, c0)) return true;
  if (r0.length === 1 && r1 && c0.length > 1 && tokenMatches(r1, c0)) {
    return true;
  }
  if (c0.length === 1 && c1 && r0.length > 1 && tokenMatches(r0, c1)) {
    return true;
  }
  return false;
}

export function authorsMatch(
  rowAuthor: string,
  candidateAuthors: readonly string[],
): boolean {
  const row = normalizeAuthor(rowAuthor);
  if (!row) return false;
  const rowSurname = surname(row);
  return candidateAuthors.some((author) => {
    const candidate = normalizeAuthor(author);
    return (
      candidate !== "" &&
      (candidate === row ||
        (surname(candidate) === rowSurname &&
          givenNamesCompatible(row, candidate)))
    );
  });
}

// by surname, so "Herman Hesse" and "Hermann Hesse" are one author
function authorKey(book: BookSearchResult) {
  const key = surname(normalizeAuthor(book.author_name?.[0] ?? ""));
  return key || book.key;
}

// the candidate with far more editions than any book by another author
function clearFavourite(candidates: readonly BookSearchResult[]) {
  const editions = (book: BookSearchResult) => book.edition_count ?? 0;
  const top = candidates.reduce((best, book) =>
    editions(book) > editions(best) ? book : best,
  );
  const rival = Math.max(
    0,
    ...candidates
      .filter((book) => authorKey(book) !== authorKey(top))
      .map(editions),
  );
  return editions(top) >= MATCH_MIN_EDITIONS &&
    editions(top) >= MATCH_EDITION_RATIO * rival
    ? top
    : undefined;
}

// candidates are in Open Library's search order
export function matchTitle(
  row: { title: string; author: string },
  candidates: readonly BookSearchResult[],
): TitleMatch {
  const passing = candidates.filter(
    (book) =>
      titlesMatch(row.title, book.title) &&
      (!row.author.trim() || authorsMatch(row.author, book.author_name ?? [])),
  );

  // Open Library often has several works for one book, so only books by
  // different authors make a row without an author ambiguous
  const byAuthor = new Map<string, BookSearchResult>();
  for (const book of passing) {
    if (!byAuthor.has(authorKey(book))) byAuthor.set(authorKey(book), book);
  }

  const [first] = passing;
  if (!first) return { status: "none" };
  if (row.author.trim() || byAuthor.size === 1) {
    return { status: "matched", book: first };
  }

  const favourite = clearFavourite(passing);
  if (favourite) return { status: "matched", book: favourite };
  return {
    status: "ambiguous",
    candidates: [...byAuthor.values()].slice(0, MATCH_MAX_CANDIDATES),
  };
}

// a match the user should look at: Open Library's title or author differs
// from the file's, as with an ISBN for another book. A subtitle in the file
// that Open Library's title leaves out doesn't count.
export function matchNeedsCheck(
  row: { title: string; author: string },
  book: BookSearchResult,
): boolean {
  const bookTitle = normalizeTitle(book.title);
  const sameTitle =
    bookTitle !== "" &&
    (normalizeTitle(row.title) === bookTitle ||
      normalizeTitle(row.title.split(":")[0]!) === bookTitle);
  return (
    !sameTitle ||
    (row.author.trim() !== "" &&
      !authorsMatch(row.author, book.author_name ?? []))
  );
}

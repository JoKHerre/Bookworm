// Shapes of Open Library's responses, validated before the server uses them.
import z from "zod";

import { bookSearchResult, similarBookResult } from "../../../shared/books.ts";

export const openLibrarySearchResponse = z.object({
  docs: z.array(bookSearchResult),
  numFound: z.number().optional(),
  num_found: z.number().optional(),
});

export const openLibrarySimilarBook = similarBookResult.extend({
  key: z.string(),
  subject: z.array(z.string()).optional(),
});

// Validate each candidate separately so one malformed book does not lose the rest.
export const openLibrarySimilarSearchResponse = z.object({
  docs: z.array(z.unknown()),
});

// A merged work: Open Library points the old key at the work it became.
export const openLibraryRedirect = z.object({
  type: z.object({ key: z.literal("/type/redirect") }),
  location: z.string(),
});

export const openLibraryWork = z.object({
  authors: z
    .array(z.object({ author: z.object({ key: z.string() }) }))
    .optional(),
  key: z.string(),
  title: z.string(),
  description: z
    .union([z.string(), z.object({ value: z.string() })])
    .optional(),
  first_publish_date: z.string().optional(),
  covers: z.array(z.number()).optional(),
  subjects: z.array(z.string()).optional(),
});

export const openLibraryWorkRecord = z.union([
  openLibraryRedirect,
  openLibraryWork,
]);

export const openLibraryEdition = z.object({
  key: z.string(),
  languages: z.array(z.object({ key: z.string() })).optional(),
  physical_format: z.string().optional(),
  isbn_13: z.array(z.string()).optional(),
  isbn_10: z.array(z.string()).optional(),
});

export const openLibraryEditionsResponse = z.object({
  size: z.number().int().nonnegative(),
  entries: z.array(openLibraryEdition),
});

export const openLibraryAuthorKey = z.string().regex(/^\/authors\/OL\d+A$/);

export const openLibraryAuthor = z.object({
  name: z.string().optional(),
});

export const openLibraryAuthorRecord = z.union([
  openLibraryRedirect,
  openLibraryAuthor,
]);

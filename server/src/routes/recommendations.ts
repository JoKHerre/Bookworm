import { Router, type Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { bookRatings, savedBooks, userGenres } from "../db/schema.ts";
import { requireAuth } from "../auth/middleware.ts";
import { withDisconnectSignal } from "./disconnect.ts";
import { getGenreBooks } from "../services/openLibrary.ts";
import type { ApiError } from "../../../shared/api.ts";
import {
  MAX_RECOMMENDATIONS,
  recommendationsResponse,
  type BookSearchResult,
  type RecommendationsResponse,
} from "../../../shared/books.ts";
import { sortGenres } from "../../../shared/interests.ts";

export const recommendationsRouter: Router = Router();
recommendationsRouter.use(requireAuth);

export const MAX_CONCURRENT_GENRE_REQUESTS = 4;

// Take each genre's first book, then each genre's second, and so on, so one
// genre doesn't crowd out the rest.
function mergeGenreBooks(
  lists: BookSearchResult[][],
  excludedKeys: Set<string>,
): BookSearchResult[] {
  const books: BookSearchResult[] = [];
  const seen = new Set(excludedKeys);
  const longest = Math.max(...lists.map((list) => list.length));

  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const book = list[i];
      if (!book || seen.has(book.key)) continue;
      seen.add(book.key);
      books.push(book);
      if (books.length === MAX_RECOMMENDATIONS) return books;
    }
  }
  return books;
}

// GET /api/recommendations: books from the genres the signed-in user likes,
// leaving out books they saved or rated
recommendationsRouter.get(
  "/",
  async (_req, res: Response<RecommendationsResponse | ApiError>) => {
    const userId = res.locals.user!.id;
    const genreRows = await db
      .select({ genre: userGenres.genre })
      .from(userGenres)
      .where(eq(userGenres.userId, userId));
    const genres = sortGenres(genreRows.map(({ genre }) => genre));
    if (genres.length === 0) {
      res.json({ books: [] });
      return;
    }

    const [savedRows, ratedRows] = await Promise.all([
      db
        .select({ bookKey: savedBooks.bookKey })
        .from(savedBooks)
        .where(eq(savedBooks.userId, userId)),
      db
        .select({ bookKey: bookRatings.bookKey })
        .from(bookRatings)
        .where(eq(bookRatings.userId, userId)),
    ]);

    await withDisconnectSignal(res, async (signal) => {
      const results: PromiseSettledResult<BookSearchResult[]>[] = new Array(
        genres.length,
      );
      let next = 0;
      async function worker() {
        while (next < genres.length) {
          const index = next++;
          try {
            const value = await getGenreBooks(genres[index]!, signal);
            results[index] = { status: "fulfilled", value };
          } catch (reason) {
            results[index] = { status: "rejected", reason };
          }
        }
      }
      await Promise.all(
        Array.from(
          { length: Math.min(MAX_CONCURRENT_GENRE_REQUESTS, genres.length) },
          worker,
        ),
      );
      if (signal.aborted || res.destroyed) return;

      const lists: BookSearchResult[][] = [];
      results.forEach((result, i) => {
        if (result.status === "fulfilled") lists.push(result.value);
        else console.error(`${genres[i]} books error:`, result.reason);
      });
      if (lists.length === 0) {
        res.status(502).json({ error: "Unable to retrieve recommendations" });
        return;
      }

      const excludedKeys = new Set(
        [...savedRows, ...ratedRows].map(({ bookKey }) => bookKey),
      );
      res.json(
        recommendationsResponse.parse({
          books: mergeGenreBooks(lists, excludedKeys),
        }),
      );
    });
  },
);

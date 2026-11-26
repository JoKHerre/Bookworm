import { Router, type Response } from "express";
import type { ApiError } from "../../../shared/api.ts";
import {
  bookSuggestionsQuery,
  bookDetailsQuery,
  bookISBNsQuery,
  bookSearchQuery,
  similarBooksQuery,
  type BookDetails,
  type BookISBNs,
  type BookSearchResponse,
  type SimilarBooksResponse,
} from "../../../shared/books.ts";

import { requireAuth } from "../auth/middleware.ts";
import {
  matchImportRequest,
  type MatchImportResponse,
} from "../../../shared/bookMatch.ts";
import { checkBookAvailability } from "../services/bookAvailability.ts";
import type { AvailabilityResponse } from "../../../shared/availability.ts";

import {
  searchOpenLibrarySuggestions,
  searchOpenLibrary,
  getBookDetails,
  getISBNsForWork,
  getSimilarBooks,
  matchImportRows,
  OpenLibraryError,
} from "../services/openLibrary.ts";

import {
  titleSearchQuery,
  type TitleSearchResponse,
} from "../../../shared/titleSearch.ts";
import { searchLibraryByTitle } from "../services/libraryCatalog.ts";
import { getContentWarningsForWork } from "../services/contentWarnings.ts";
import {
  contentWarningsQuery,
  type ContentWarningsResponse,
} from "../../../shared/contentWarnings.ts";

export const booksRouter: Router = Router();

function withDisconnectSignal<T>(
  res: Response,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  // A normal response also emits close; only an unfinished response means the
  // caller disconnected and no longer needs upstream work to continue.
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);
  return run(controller.signal).finally(() => {
    res.off("close", onClose);
  });
}

booksRouter.get(
  "/content-warnings",
  async (req, res: Response<ContentWarningsResponse | ApiError>) => {
    const parsed = contentWarningsQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid book key" });
      return;
    }

    await withDisconnectSignal(res, async (signal) => {
      try {
        const result = await getContentWarningsForWork(parsed.data.key, signal);
        if (!res.destroyed) res.json(result);
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Book content warning lookup error:", error);
        if (error instanceof OpenLibraryError && error.status === 404) {
          res.status(404).json({ error: "Book not found" });
          return;
        }
        res
          .status(502)
          .json({ error: "Unable to retrieve book content warnings" });
      }
    });
  },
);

booksRouter.get(
  "/suggestions",
  async (req, res: Response<BookSearchResponse | ApiError>) => {
    const parsed = bookSuggestionsQuery.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid suggestion query",
      });
      return;
    }

    await withDisconnectSignal(res, async (signal) => {
      try {
        const results = await searchOpenLibrarySuggestions(
          parsed.data.q,
          signal,
        );
        if (!res.destroyed) res.json(results);
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Book suggestions error:", error);

        res.status(502).json({
          error: "Unable to retrieve book suggestions from Open Library",
        });
      }
    });
  },
);

booksRouter.get(
  "/search",
  async (req, res: Response<BookSearchResponse | ApiError>) => {
    let genre = req.query.genre;
    if (typeof genre === "string") genre = [genre];
    if (Array.isArray(genre)) genre = genre.filter((value) => value !== "");

    const parsed = bookSearchQuery.safeParse({ ...req.query, genre });

    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid search query",
      });
      return;
    }
    await withDisconnectSignal(res, async (signal) => {
      try {
        const results = await searchOpenLibrary(parsed.data, [], signal);
        if (!res.destroyed) res.json(results);
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Book search error:", error);

        res.status(502).json({
          error: "Unable to retrieve books from Open Library",
        });
      }
    });
  },
);

booksRouter.get(
  "/details",
  async (req, res: Response<BookDetails | ApiError>) => {
    const parsed = bookDetailsQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid book key",
      });
      return;
    }

    await withDisconnectSignal(res, async (signal) => {
      try {
        const includeAuthors = parsed.data.includeAuthors !== "false";
        const book = await getBookDetails(
          parsed.data.key,
          includeAuthors,
          signal,
        );
        if (!res.destroyed) res.json(book);
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Book details error:", error);

        if (error instanceof OpenLibraryError && error.status === 404) {
          res.status(404).json({
            error: "Book not found",
          });
          return;
        }

        res.status(502).json({
          error: "Unable to retrieve book details",
        });
      }
    });
  },
);

booksRouter.get(
  "/similar",
  async (req, res: Response<SimilarBooksResponse | ApiError>) => {
    const parsed = similarBooksQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid book key" });
      return;
    }

    await withDisconnectSignal(res, async (signal) => {
      try {
        const result = await getSimilarBooks(parsed.data.key, signal);
        if (!res.destroyed) res.json(result);
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Similar books lookup error:", error);

        if (error instanceof OpenLibraryError && error.status === 404) {
          res.status(404).json({ error: "Book not found" });
          return;
        }
        res.status(502).json({ error: "Unable to retrieve similar books" });
      }
    });
  },
);

// match imported rows to Open Library works (the book importer)
booksRouter.post(
  "/match",
  requireAuth,
  async (req, res: Response<MatchImportResponse | ApiError>) => {
    const parsed = matchImportRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid match request" });
      return;
    }

    await withDisconnectSignal(res, async (signal) => {
      try {
        const results = await matchImportRows(parsed.data.rows, signal);
        if (!res.destroyed) res.json({ results });
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        throw error;
      }
    });
  },
);

booksRouter.get("/isbns", async (req, res: Response<BookISBNs | ApiError>) => {
  const parsed = bookISBNsQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? "Invalid ISBN query",
    });
    return;
  }

  await withDisconnectSignal(res, async (signal) => {
    try {
      const result = await getISBNsForWork(parsed.data, signal);
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (signal.aborted || res.destroyed) return;
      console.error("Book ISBN lookup error:", error);
      if (error instanceof OpenLibraryError && error.status === 404) {
        res.status(404).json({ error: "Book not found" });
        return;
      }
      res.status(502).json({ error: "Unable to retrieve ISBNs" });
    }
  });
});

booksRouter.get(
  "/availability",
  async (req, res: Response<AvailabilityResponse | ApiError>) => {
    const parsed = bookDetailsQuery.pick({ key: true }).safeParse(req.query);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? "Invalid book key" });
      return;
    }

    const started = Date.now();
    await withDisconnectSignal(res, async (signal) => {
      try {
        const result = await checkBookAvailability(parsed.data.key, signal);
        if (!res.destroyed) res.json(result);
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Availability check failed:", {
          workKey: parsed.data.key,
          durationMs: Date.now() - started,
          error,
        });
        if (error instanceof OpenLibraryError && error.status === 404) {
          res.status(404).json({ error: "Book not found" });
          return;
        }
        res.status(502).json({ error: "Could not check library availability" });
      }
    });
  },
);

booksRouter.get(
  "/library-search",
  async (req, res: Response<TitleSearchResponse | ApiError>) => {
    const parsed = titleSearchQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid library search",
      });
      return;
    }

    const started = Date.now();
    await withDisconnectSignal(res, async (signal) => {
      try {
        const results = await searchLibraryByTitle(
          parsed.data.title,
          parsed.data.format,
          signal,
        );
        if (!res.destroyed) res.json({ results });
      } catch (error) {
        if (signal.aborted || res.destroyed) return;
        console.error("Library title search failed:", {
          title: parsed.data.title,
          format: parsed.data.format,
          durationMs: Date.now() - started,
          error,
        });
        res.status(502).json({ error: "Could not search the library catalog" });
      }
    });
  },
);

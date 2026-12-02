import { and, eq } from "drizzle-orm";
import { Router, type Response } from "express";
import { withBookIdentity } from "../services/bookIdentity.ts";
import { bookRatings } from "../db/schema.ts";
import { requireAuth } from "../auth/middleware.ts";
import type { ApiError } from "../../../shared/api.ts";
import {
  ratingsQuery,
  saveRatingBody,
  type BookRatingResponse,
  type BookRatingsResponse,
} from "../../../shared/ratings.ts";

export const ratingsRouter: Router = Router();
ratingsRouter.use(requireAuth);

// GET /api/ratings: the signed-in user's ratings, or with ?bookKey= just that book's
ratingsRouter.get(
  "/",
  async (req, res: Response<BookRatingsResponse | ApiError>) => {
    const parsed = ratingsQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid book key" });
      return;
    }
    const { bookKey } = parsed.data;

    const ratings = await withBookIdentity(
      res.locals.user!.id,
      bookKey ? [bookKey] : [],
      async (tx, canonical) =>
        tx
          .select({ bookKey: bookRatings.bookKey, rating: bookRatings.rating })
          .from(bookRatings)
          .where(
            and(
              eq(bookRatings.userId, res.locals.user!.id),
              bookKey === undefined
                ? undefined
                : eq(bookRatings.bookKey, canonical(bookKey)),
            ),
          )
          .orderBy(bookRatings.id),
    );

    res.json({ ratings });
  },
);

// define PUT /api/ratings endpoint for saving or updating the user's rating of a book
ratingsRouter.put(
  "/",
  async (req, res: Response<BookRatingResponse | ApiError>) => {
    // a strict object rejects extra fields such as a userId
    const parsed = saveRatingBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid rating" });
      return;
    }

    // insert a new rating, or update the existing one for this (user, book) pair
    const [savedRating] = await withBookIdentity(
      res.locals.user!.id,
      [parsed.data.bookKey],
      async (tx, canonical) =>
        tx
          .insert(bookRatings)
          .values({
            userId: res.locals.user!.id,
            bookKey: canonical(parsed.data.bookKey),
            rating: parsed.data.rating,
          })
          .onConflictDoUpdate({
            target: [bookRatings.userId, bookRatings.bookKey],
            set: { rating: parsed.data.rating, updatedAt: new Date() },
          })
          .returning({
            bookKey: bookRatings.bookKey,
            rating: bookRatings.rating,
          }),
    );

    res.status(200).json(savedRating);
  },
);

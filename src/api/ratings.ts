import z from "zod";
import { openLibraryWorkKey } from "../../shared/books";
import {
  MAX_RATING,
  MIN_RATING,
  type BookRatingResponse,
} from "../../shared/ratings";
import { apiRequest, userError } from "./client";

const ratingsListResponse = z.object({
  ratings: z.array(
    z.object({
      bookKey: openLibraryWorkKey,
      rating: z.number().int().min(MIN_RATING).max(MAX_RATING),
    }),
  ),
});

// save (or update) the signed-in user's rating of a book
export async function saveRating(
  bookKey: string,
  rating: number,
): Promise<BookRatingResponse> {
  try {
    return await apiRequest<BookRatingResponse>("/api/ratings", {
      method: "PUT",
      body: { bookKey, rating },
    });
  } catch (err) {
    throw userError(err, {
      fallback: "Could not save your rating.",
      byStatus: {
        0: "Unable to connect.",
        401: "Please log in to rate books.",
        502: "Could not save your rating. Please try again.",
      },
      useServerMessage: true,
    });
  }
}

// fetch the signed-in user's ratings: all of them, or only bookKey's
export async function getRatings(
  signal?: AbortSignal,
  bookKey?: string,
): Promise<BookRatingResponse[]> {
  const query = bookKey ? `?${new URLSearchParams({ bookKey })}` : "";
  try {
    const data = await apiRequest<unknown>(`/api/ratings${query}`, {
      signal,
    });
    const parsed = ratingsListResponse.safeParse(data);
    if (!parsed.success) throw new Error("Could not load your ratings.");
    return parsed.data.ratings;
  } catch (err) {
    throw userError(err, {
      fallback: "Could not load your ratings.",
      byStatus: { 0: "Unable to connect." },
    });
  }
}

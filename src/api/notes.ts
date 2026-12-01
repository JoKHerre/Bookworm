import type { BookNoteResponse, BookNotesResponse } from "../../shared/notes";
import { apiRequest, userError } from "./client";

export async function getNotes(
  bookKey: string,
  signal?: AbortSignal,
): Promise<BookNoteResponse[]> {
  try {
    const data = await apiRequest<BookNotesResponse>(
      `/api/notes?${new URLSearchParams({ bookKey })}`,
      { signal },
    );
    return data.notes;
  } catch (error) {
    throw userError(error, { fallback: "Could not load your notes." });
  }
}

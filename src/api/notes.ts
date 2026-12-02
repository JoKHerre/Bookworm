import type { BookNoteResponse, BookNotesResponse } from "../../shared/notes";
import { apiRequest, userError } from "./client";

export async function getNotes(
  bookKey: string,
  signal?: AbortSignal,
): Promise<BookNoteResponse[]> {
  let data: Partial<BookNotesResponse> | null;
  try {
    data = await apiRequest<Partial<BookNotesResponse> | null>(
      `/api/notes?${new URLSearchParams({ bookKey })}`,
      { signal },
    );
  } catch (error) {
    throw userError(error, { fallback: "Could not load your notes." });
  }
  if (!data || !Array.isArray(data.notes)) {
    throw new Error("Could not load your notes.");
  }
  return data.notes;
}

const missingNote =
  "This note could not be found. Reload the page to refresh your notes.";

export async function createNote(
  bookKey: string,
  content: string,
  reference: string | null,
  signal?: AbortSignal,
): Promise<BookNoteResponse> {
  try {
    return await apiRequest<BookNoteResponse>("/api/notes", {
      method: "POST",
      body: { bookKey, content, reference },
      signal,
    });
  } catch (error) {
    throw userError(error, {
      fallback: "Could not save your note. Please try again.",
      byStatus: { 400: "Check your note and reference, then try again." },
    });
  }
}

export async function updateNote(
  noteId: number,
  changes: { content?: string; reference?: string | null },
  signal?: AbortSignal,
): Promise<BookNoteResponse> {
  try {
    return await apiRequest<BookNoteResponse>(`/api/notes/${noteId}`, {
      method: "PATCH",
      body: changes,
      signal,
    });
  } catch (error) {
    throw userError(error, {
      fallback: "Could not save your note. Please try again.",
      byStatus: {
        400: "Check your note and reference, then try again.",
        404: missingNote,
      },
    });
  }
}

export async function deleteNote(
  noteId: number,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await apiRequest<null>(`/api/notes/${noteId}`, {
      method: "DELETE",
      signal,
    });
  } catch (error) {
    throw userError(error, {
      fallback: "Could not delete your note. Please try again.",
      byStatus: { 404: missingNote },
    });
  }
}

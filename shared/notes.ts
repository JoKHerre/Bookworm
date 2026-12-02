import z from "zod";
import { openLibraryWorkKey } from "./books.ts";

export const NOTE_CONTENT_MAX_LENGTH = 10000;
export const NOTE_REFERENCE_MAX_LENGTH = 100;

export function countNoteCharacters(value: string): number {
  return [...value].length;
}

// PostgreSQL char_length counts Unicode code points, rather than UTF-16 code units.
// Preserve formatting; only reject empty/whitespace-only and unstorable text.
function noteText(maxLength: number, field: "note" | "reference") {
  return z
    .string()
    .refine((value) => !value.includes("\0"), {
      message: `Your ${field} contains unsupported characters.`,
    })
    .refine((value) => countNoteCharacters(value) <= maxLength, {
      message: `Your ${field} exceeds the character limit.`,
    })
    .refine((value) => /[^ \t\n\r\f\v]/.test(value), {
      message: `Enter a ${field}.`,
    });
}

// JavaScript's $ can match before a final newline; PostgreSQL requires the
// whole work key. Keep this extra check local to notes.
const noteBookKey = openLibraryWorkKey.refine((key) => key.endsWith("W"));

const content = noteText(NOTE_CONTENT_MAX_LENGTH, "note");
const reference = noteText(NOTE_REFERENCE_MAX_LENGTH, "reference").nullable();

export const createNoteBody = z.strictObject({
  bookKey: noteBookKey,
  content,
  reference: reference.optional(),
});

// updates should be able to accept content only, reference only, or both
export const updateNoteBody = createNoteBody
  .omit({ bookKey: true })
  .partial()
  .refine(
    (value) => value.content !== undefined || value.reference !== undefined,
  );

export const notesQuery = z.strictObject({ bookKey: noteBookKey.optional() });

export interface BookNoteResponse<D = string> {
  id: number;
  bookKey: string;
  content: string;
  reference: string | null;
  createdAt: D;
  updatedAt: D;
}

export interface BookNotesResponse<D = string> {
  notes: BookNoteResponse<D>[];
}

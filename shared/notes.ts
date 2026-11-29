import z from "zod";
import { openLibraryWorkKey } from "./books.ts";

// PostgreSQL char_length counts Unicode code points, rather than UTF-16 code units.
// Preserve formatting; only reject empty/whitespace-only and unstorable text.
function noteText(maxLength: number) {
  return z.string().refine((value) => {
    const length = [...value].length;
    return (
      length >= 1 &&
      length <= maxLength &&
      /[^ \t\n\r\f\v]/.test(value) &&
      !value.includes("\0")
    );
  });
}

// JavaScript's $ can match before a final newline; PostgreSQL requires the
// whole work key. Keep this extra check local to notes.
const noteBookKey = openLibraryWorkKey.refine((key) => key.endsWith("W"));

// note content can be up to 10k code points
// reference is optional and can be up to 100 code points
const content = noteText(10000);
const reference = noteText(100).nullable();

export const createNoteBody = z.strictObject({
  bookKey: noteBookKey,
  content,
  reference: reference.optional(),
});

// updates should be able to accept content only, reference only, or both
export const updateNoteBody = z
  .strictObject({
    content: content.optional(),
    reference: reference.optional(),
  })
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

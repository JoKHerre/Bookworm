import { and, desc, eq } from "drizzle-orm";
import { Router, type Response } from "express";
import type { ApiError } from "../../../shared/api.ts";
import {
  createNoteBody,
  notesQuery,
  updateNoteBody,
  type BookNoteResponse,
  type BookNotesResponse,
} from "../../../shared/notes.ts";
import { requireAuth } from "../auth/middleware.ts";
import {
  withBookIdentity,
  withUserBookLock,
} from "../services/bookIdentity.ts";
import { bookNotes } from "../db/schema.ts";
import { parsePositiveId } from "./params.ts";

const noteFields = {
  id: bookNotes.id,
  bookKey: bookNotes.bookKey,
  content: bookNotes.content,
  reference: bookNotes.reference,
  createdAt: bookNotes.createdAt,
  updatedAt: bookNotes.updatedAt,
};

// helper to check that a note has both the given ID and user ID, for ownership verification
function ownedNote(id: number, userId: number) {
  return and(eq(bookNotes.id, id), eq(bookNotes.userId, userId));
}

function isNoteCheckViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    error.code === "23514" &&
    "constraint" in error &&
    [
      "book_notes_book_key_valid",
      "book_notes_content_valid",
      "book_notes_reference_valid",
    ].includes(String(error.constraint))
  )
    return true;
  return "cause" in error && isNoteCheckViolation(error.cause);
}

function handleNoteWriteError(error: unknown, res: Response) {
  if (!isNoteCheckViolation(error)) throw error;
  res.status(400).json({ error: "Invalid note" });
}

export const notesRouter: Router = Router();
notesRouter.use(requireAuth);

notesRouter.param("noteId", (_req, res, next, value: string) => {
  if (parsePositiveId(value) === null || /[^0-9]/.test(value)) {
    res.status(400).json({ error: "Invalid note ID" });
    return;
  }
  next();
});

notesRouter.post(
  "/",
  async (req, res: Response<BookNoteResponse<Date> | ApiError>) => {
    const parsed = createNoteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid note" });
      return;
    }
    try {
      const [note] = await withBookIdentity(
        res.locals.user!.id,
        [parsed.data.bookKey],
        async (tx, canonical) =>
          tx
            .insert(bookNotes)
            .values({
              ...parsed.data,
              bookKey: canonical(parsed.data.bookKey),
              userId: res.locals.user!.id,
            })
            .returning(noteFields),
      );
      res.status(201).json(note!);
    } catch (error) {
      handleNoteWriteError(error, res);
    }
  },
);

notesRouter.get(
  "/",
  async (req, res: Response<BookNotesResponse<Date> | ApiError>) => {
    const parsed = notesQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid book key" });
      return;
    }
    const { bookKey } = parsed.data;
    const notes = await withBookIdentity(
      res.locals.user!.id,
      bookKey === undefined ? [] : [bookKey],
      async (tx, canonical) =>
        tx
          .select(noteFields)
          .from(bookNotes)
          .where(
            and(
              eq(bookNotes.userId, res.locals.user!.id),
              bookKey === undefined
                ? undefined
                : eq(bookNotes.bookKey, canonical(bookKey)),
            ),
          )
          .orderBy(desc(bookNotes.updatedAt), desc(bookNotes.id)),
    );
    res.json({ notes });
  },
);

notesRouter.get(
  "/:noteId",
  async (req, res: Response<BookNoteResponse<Date> | ApiError>) => {
    const [note] = await withBookIdentity(res.locals.user!.id, [], async (tx) =>
      tx
        .select(noteFields)
        .from(bookNotes)
        .where(ownedNote(Number(req.params.noteId), res.locals.user!.id)),
    );
    if (!note) {
      res.status(404).json({ error: "Note not found" });
      return;
    }
    res.json(note);
  },
);

notesRouter.patch(
  "/:noteId",
  async (req, res: Response<BookNoteResponse<Date> | ApiError>) => {
    const parsed = updateNoteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid note" });
      return;
    }
    try {
      // A single scoped update preserves omitted fields without a read/write race.
      const [note] = await withUserBookLock(res.locals.user!.id, async (tx) =>
        tx
          .update(bookNotes)
          .set({
            ...parsed.data,
            updatedAt: new Date(),
          })
          .where(ownedNote(Number(req.params.noteId), res.locals.user!.id))
          .returning(noteFields),
      );
      if (!note) {
        res.status(404).json({ error: "Note not found" });
        return;
      }
      res.json(note);
    } catch (error) {
      handleNoteWriteError(error, res);
    }
  },
);

notesRouter.delete("/:noteId", async (req, res: Response<ApiError>) => {
  const [deleted] = await withUserBookLock(res.locals.user!.id, async (tx) =>
    tx
      .delete(bookNotes)
      .where(ownedNote(Number(req.params.noteId), res.locals.user!.id))
      .returning({ id: bookNotes.id }),
  );
  if (!deleted) {
    res.status(404).json({ error: "Note not found" });
    return;
  }
  res.status(204).end();
});

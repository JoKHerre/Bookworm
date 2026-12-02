import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { BookNoteResponse } from "../../shared/notes";
import { createNote, deleteNote, getNotes, updateNote } from "../api/notes";
import { useAuth } from "../auth/useAuth";
import NoteForm from "./NoteForm";
import "./BookNotesSection.css";

interface Props {
  bookKey: string;
  onLogin: () => void;
  focusOnMount?: boolean;
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

function NotesHeading({ focusOnMount = false }: { focusOnMount?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView?.({ block: "start" });
    }
  }, [focusOnMount]);
  return (
    <h2 id="my-notes" tabIndex={-1} ref={heading}>
      My Notes
    </h2>
  );
}

function NoteCard({
  note,
  locked,
  onEdit,
  onDelete,
  editor,
  confirmation,
}: {
  note: BookNoteResponse;
  locked: boolean;
  onEdit: () => void;
  onDelete: () => void;
  editor?: ReactNode;
  confirmation?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const textId = useId();
  const characters = [...note.content];
  const isLong = characters.length > 300;

  return (
    <li className="book-note-card" tabIndex={-1} data-note-id={note.id}>
      {editor ?? (
        <>
          <p className="book-note-text" id={textId}>
            {isLong && !expanded
              ? `${characters.slice(0, 300).join("")}…`
              : note.content}
          </p>
          {isLong && (
            <button
              className="book-notes-button book-note-expand"
              type="button"
              aria-expanded={expanded}
              aria-controls={textId}
              aria-label={`${expanded ? "Show less" : "Show more"} of note ${note.id}`}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          )}
          {note.reference !== null && (
            <p className="book-note-reference">
              <span className="book-note-reference-label">Reference:</span>{" "}
              <span>{note.reference}</span>
            </p>
          )}
          <p className="book-note-date">
            Updated{" "}
            <time dateTime={note.updatedAt}>
              {dateFormat.format(new Date(note.updatedAt))}
            </time>
          </p>
          <div className="book-note-actions">
            <button
              type="button"
              className="book-notes-button book-note-action"
              aria-label={`Edit note ${note.id}`}
              data-note-edit={note.id}
              disabled={locked}
              onClick={onEdit}
            >
              Edit
            </button>
            <button
              type="button"
              className="book-notes-button book-note-action book-note-delete"
              aria-label={`Delete note ${note.id}`}
              data-note-delete={note.id}
              disabled={locked}
              onClick={onDelete}
            >
              Delete
            </button>
          </div>
        </>
      )}
      {confirmation}
    </li>
  );
}

type NotesState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "success"; notes: BookNoteResponse[] };

type ActiveEditor =
  { kind: "create" } | { kind: "edit" | "delete"; id: number };

function SignedInNotes({
  bookKey,
  focusOnMount,
}: {
  bookKey: string;
  focusOnMount?: boolean | undefined;
}) {
  const [state, setState] = useState<NotesState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState<ActiveEditor | null>(null);
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState("");
  const [message, setMessage] = useState("");
  const mutation = useRef<AbortController | null>(null);
  const section = useRef<HTMLElement>(null);
  const focusTarget = useRef<string | null>(null);
  const deleteCancel = useRef<HTMLButtonElement>(null);

  useEffect(() => () => mutation.current?.abort(), []);
  useLayoutEffect(() => {
    if (focusTarget.current) {
      const element = section.current?.querySelector<HTMLElement>(
        focusTarget.current,
      );
      if (element) {
        element.focus();
        focusTarget.current = null;
      }
    }
  });
  useEffect(() => {
    if (active?.kind === "delete") deleteCancel.current?.focus();
  }, [active]);

  function open(editor: ActiveEditor) {
    if (active || mutation.current) return;
    setMutationError("");
    setMessage("");
    setActive(editor);
  }

  function cancel() {
    if (mutation.current || !active) return;
    focusTarget.current =
      active.kind === "create"
        ? "[data-add-note]"
        : `[data-note-${active.kind}="${active.id}"]`;
    setActive(null);
    setMutationError("");
  }

  async function save(content: string, reference: string | null) {
    if (mutation.current || !active || active.kind === "delete") return;
    const editor = active;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setMutationError("");
    try {
      const saved =
        editor.kind === "create"
          ? await createNote(bookKey, content, reference, controller.signal)
          : await updateNote(
              editor.id,
              { content, reference },
              controller.signal,
            );
      if (controller.signal.aborted) return;
      setState((current) =>
        current.status === "success"
          ? {
              status: "success",
              notes: [
                ...current.notes.filter((note) => note.id !== saved.id),
                saved,
              ].sort(
                (a, b) =>
                  Date.parse(b.updatedAt) - Date.parse(a.updatedAt) ||
                  b.id - a.id,
              ),
            }
          : current,
      );
      focusTarget.current = `[data-note-id="${saved.id}"]`;
      setActive(null);
      setMessage(editor.kind === "create" ? "Note saved." : "Changes saved.");
    } catch (error) {
      if (!controller.signal.aborted)
        setMutationError(
          error instanceof Error
            ? error.message
            : "Could not save your note. Please try again.",
        );
    } finally {
      if (!controller.signal.aborted) {
        mutation.current = null;
        setBusy(false);
      }
    }
  }

  async function confirmDelete() {
    if (
      mutation.current ||
      active?.kind !== "delete" ||
      state.status !== "success"
    )
      return;
    const id = active.id;
    const index = state.notes.findIndex((note) => note.id === id);
    const next = state.notes[index + 1] ?? state.notes[index - 1];
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setMutationError("");
    try {
      await deleteNote(id, controller.signal);
      if (controller.signal.aborted) return;
      setState((current) =>
        current.status === "success"
          ? {
              status: "success",
              notes: current.notes.filter((note) => note.id !== id),
            }
          : current,
      );
      focusTarget.current = next
        ? `[data-note-id="${next.id}"]`
        : "[data-add-note]";
      setActive(null);
      setMessage("Note deleted.");
    } catch (error) {
      if (!controller.signal.aborted)
        setMutationError(
          error instanceof Error
            ? error.message
            : "Could not delete your note. Please try again.",
        );
    } finally {
      if (!controller.signal.aborted) {
        mutation.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    getNotes(bookKey, controller.signal)
      .then((notes) => {
        if (!controller.signal.aborted) setState({ status: "success", notes });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [bookKey, attempt]);

  function retry() {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }

  return (
    <section
      ref={section}
      className="book-notes"
      aria-label="My Notes"
      aria-busy={state.status === "loading"}
    >
      <NotesHeading focusOnMount={focusOnMount} />
      <p className="book-notes-privacy">Only visible to you</p>
      {(active === null || active.kind === "delete") && (
        <button
          className="book-notes-button"
          data-add-note
          type="button"
          disabled={state.status !== "success" || active !== null || busy}
          onClick={() => open({ kind: "create" })}
        >
          Add note
        </button>
      )}
      <p aria-live="polite" className="book-note-message">
        {message}
      </p>
      {active?.kind === "create" && (
        <NoteForm
          bookKey={bookKey}
          busy={busy}
          error={mutationError}
          onSave={(content, reference) => void save(content, reference)}
          onCancel={cancel}
        />
      )}
      {state.status === "loading" ? (
        <p role="status">Loading your notes...</p>
      ) : state.status === "error" ? (
        <>
          <p role="alert">Could not load your notes.</p>
          <button className="book-notes-button" type="button" onClick={retry}>
            Retry loading notes
          </button>
        </>
      ) : state.notes.length === 0 ? (
        <p className="book-notes-empty">No notes yet for this book.</p>
      ) : (
        <ul className="book-notes-list">
          {state.notes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              locked={active !== null || busy}
              onEdit={() => open({ kind: "edit", id: note.id })}
              onDelete={() => open({ kind: "delete", id: note.id })}
              editor={
                active?.kind === "edit" && active.id === note.id ? (
                  <NoteForm
                    bookKey={bookKey}
                    note={note}
                    busy={busy}
                    error={mutationError}
                    onSave={(content, reference) =>
                      void save(content, reference)
                    }
                    onCancel={cancel}
                  />
                ) : undefined
              }
              confirmation={
                active?.kind === "delete" && active.id === note.id ? (
                  <div className="note-delete-confirmation" aria-busy={busy}>
                    <p>Delete this note? This cannot be undone.</p>
                    {mutationError && <p role="alert">{mutationError}</p>}
                    <div className="book-note-actions">
                      <button
                        className="book-notes-button book-note-danger"
                        type="button"
                        disabled={busy}
                        onClick={() => void confirmDelete()}
                      >
                        {busy ? "Deleting..." : "Delete note"}
                      </button>
                      <button
                        ref={deleteCancel}
                        className="book-notes-button book-note-secondary"
                        type="button"
                        disabled={busy}
                        onClick={cancel}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function BookNotesSection({
  bookKey,
  onLogin,
  focusOnMount = false,
}: Props) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) {
    return (
      <section className="book-notes" aria-label="My Notes">
        <NotesHeading focusOnMount={focusOnMount} />
        <p>Log in to view your notes for this book.</p>
        <button className="book-notes-button" type="button" onClick={onLogin}>
          Log in to view notes
        </button>
      </section>
    );
  }
  // New ownership/book contexts get fresh state before rendering private data.
  return (
    <SignedInNotes
      key={JSON.stringify([bookKey, user.id])}
      bookKey={bookKey}
      focusOnMount={focusOnMount}
    />
  );
}

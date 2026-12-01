import { useEffect, useId, useState } from "react";
import type { BookNoteResponse } from "../../shared/notes";
import { getNotes } from "../api/notes";
import { useAuth } from "../auth/useAuth";
import "./BookNotesSection.css";

interface Props {
  bookKey: string;
  onLogin: () => void;
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

function NoteCard({ note }: { note: BookNoteResponse }) {
  const [expanded, setExpanded] = useState(false);
  const textId = useId();
  const characters = [...note.content];
  const isLong = characters.length > 300;

  return (
    <li className="book-note-card">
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
    </li>
  );
}

type NotesState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "success"; notes: BookNoteResponse[] };

function SignedInNotes({ bookKey }: { bookKey: string }) {
  const [state, setState] = useState<NotesState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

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
      className="book-notes"
      aria-label="My Notes"
      aria-busy={state.status === "loading"}
    >
      <h2>My Notes</h2>
      <p className="book-notes-privacy">Only visible to you</p>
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
        <p>No notes yet for this book.</p>
      ) : (
        <ul className="book-notes-list">
          {state.notes.map((note) => (
            <NoteCard key={note.id} note={note} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function BookNotesSection({ bookKey, onLogin }: Props) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) {
    return (
      <section className="book-notes" aria-label="My Notes">
        <h2>My Notes</h2>
        <p>Log in to view your notes for this book.</p>
        <button className="book-notes-button" type="button" onClick={onLogin}>
          Log in to view notes
        </button>
      </section>
    );
  }
  // New ownership/book contexts get fresh state before rendering private data.
  return (
    <SignedInNotes key={JSON.stringify([bookKey, user.id])} bookKey={bookKey} />
  );
}

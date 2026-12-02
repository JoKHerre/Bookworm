import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  createNoteBody,
  countNoteCharacters,
  NOTE_CONTENT_MAX_LENGTH,
  NOTE_REFERENCE_MAX_LENGTH,
  type BookNoteResponse,
} from "../../shared/notes";

interface Props {
  bookKey: string;
  note?: BookNoteResponse;
  busy: boolean;
  error: string;
  onSave: (content: string, reference: string | null) => void;
  onCancel: () => void;
}

function NoteCharacterCounter({
  id,
  length,
  limit,
}: {
  id: string;
  length: number;
  limit: number;
}) {
  return (
    <p
      id={id}
      className={`note-counter${length > limit ? " note-counter--over" : ""}`}
    >
      {length.toLocaleString("en-US")} / {limit.toLocaleString("en-US")}
    </p>
  );
}

export default function NoteForm({
  bookKey,
  note,
  busy,
  error,
  onSave,
  onCancel,
}: Props) {
  const [content, setContent] = useState(note?.content ?? "");
  const [reference, setReference] = useState(note?.reference ?? "");
  const [submitted, setSubmitted] = useState(false);
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    textarea.current?.focus();
  }, []);
  const contentLength = countNoteCharacters(content);
  const referenceLength = countNoteCharacters(reference);
  // Only normalize an empty optional value within the limit; otherwise keep
  // the draft intact so the schema can report its length error.
  const normalizedReference =
    reference.trim() === "" && referenceLength <= NOTE_REFERENCE_MAX_LENGTH
      ? null
      : reference;
  const parsed = createNoteBody.safeParse({
    bookKey,
    content,
    reference: normalizedReference,
  });
  const issues = parsed.success ? [] : parsed.error.issues;
  const contentError =
    issues.find((issue) => issue.path[0] === "content")?.message ?? "";
  const referenceError =
    issues.find((issue) => issue.path[0] === "reference")?.message ?? "";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    if (!parsed.success) {
      if (contentError) textarea.current?.focus();
      else if (referenceError) referenceInput.current?.focus();
      return;
    }
    onSave(parsed.data.content, parsed.data.reference ?? null);
  }

  return (
    <form
      className="note-form"
      onSubmit={submit}
      aria-busy={busy}
      aria-labelledby={`${id}-heading`}
    >
      <h3 id={`${id}-heading`}>{note ? "Edit note" : "New note"}</h3>
      <label htmlFor={`${id}-content`}>Note</label>
      <textarea
        ref={textarea}
        id={`${id}-content`}
        rows={6}
        value={content}
        onChange={(event) => setContent(event.target.value)}
        disabled={busy}
        aria-invalid={submitted && Boolean(contentError)}
        aria-describedby={`${id}-content-count${submitted && contentError ? ` ${id}-content-error` : ""}`}
      />
      <NoteCharacterCounter
        id={`${id}-content-count`}
        length={contentLength}
        limit={NOTE_CONTENT_MAX_LENGTH}
      />
      {submitted && contentError && (
        <p id={`${id}-content-error`} className="note-field-error">
          {contentError}
        </p>
      )}
      <label htmlFor={`${id}-reference`}>Page or chapter (optional)</label>
      <input
        ref={referenceInput}
        id={`${id}-reference`}
        value={reference}
        onChange={(event) => setReference(event.target.value)}
        disabled={busy}
        aria-invalid={submitted && Boolean(referenceError)}
        aria-describedby={`${id}-reference-count${submitted && referenceError ? ` ${id}-reference-error` : ""}`}
      />
      <NoteCharacterCounter
        id={`${id}-reference-count`}
        length={referenceLength}
        limit={NOTE_REFERENCE_MAX_LENGTH}
      />
      {submitted && referenceError && (
        <p id={`${id}-reference-error`} className="note-field-error">
          {referenceError}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="book-note-actions">
        <button className="book-notes-button" type="submit" disabled={busy}>
          {busy ? "Saving..." : note ? "Save changes" : "Save note"}
        </button>
        <button
          className="book-notes-button book-note-secondary"
          type="button"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

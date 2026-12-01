import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createNoteBody } from "../../shared/notes";
import type { BookNoteResponse } from "../../shared/notes";

interface Props {
  bookKey: string;
  note?: BookNoteResponse;
  busy: boolean;
  error: string;
  onSave: (content: string, reference: string | null) => void;
  onCancel: () => void;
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
  useEffect(() => {
    textarea.current?.focus();
  }, []);
  const contentLength = [...content].length;
  const referenceLength = [...reference].length;
  const normalizedReference = reference.trim() === "" ? null : reference;
  const parsed = createNoteBody.safeParse({
    bookKey,
    content,
    reference: normalizedReference,
  });
  const contentError = content.includes("\0")
    ? "Remove unsupported null characters."
    : contentLength > 10000
      ? "Your note exceeds the character limit."
      : !/[^ \t\n\r\f\v]/.test(content)
        ? "Enter a note."
        : "";
  const referenceError = reference.includes("\0")
    ? "Remove unsupported null characters."
    : referenceLength > 100
      ? "Your reference exceeds the character limit."
      : "";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    if (contentError || referenceError || !parsed.success) {
      if (contentError) textarea.current?.focus();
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
      <p
        id={`${id}-content-count`}
        className={`note-counter${contentLength > 10000 ? " note-counter--over" : ""}`}
      >
        {contentLength.toLocaleString("en-US")} / 10,000
      </p>
      {submitted && contentError && (
        <p id={`${id}-content-error`} className="note-field-error">
          {contentError}
        </p>
      )}
      <label htmlFor={`${id}-reference`}>Page or chapter (optional)</label>
      <input
        id={`${id}-reference`}
        value={reference}
        onChange={(event) => setReference(event.target.value)}
        disabled={busy}
        aria-invalid={submitted && Boolean(referenceError)}
        aria-describedby={`${id}-reference-count${submitted && referenceError ? ` ${id}-reference-error` : ""}`}
      />
      <p
        id={`${id}-reference-count`}
        className={`note-counter${referenceLength > 100 ? " note-counter--over" : ""}`}
      >
        {referenceLength.toLocaleString("en-US")} / 100
      </p>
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

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { BookNoteResponse } from "../../shared/notes";
import { createNote, deleteNote, getNotes, updateNote } from "../api/notes";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { AuthProvider } from "../auth/AuthContext";
import { jsonResponse } from "../test/renderWithProviders";
import BookNotesSection from "./BookNotesSection";

vi.mock("../api/notes", () => ({
  getNotes: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
}));
const USER = { id: 1, email: "first@example.test" };
const OTHER = { id: 2, email: "other@example.test" };
const KEY = "/works/OL1W";
const onLogin = vi.fn();
const note = (id: number, content = `Thought ${id}`): BookNoteResponse => ({
  id,
  bookKey: KEY,
  content,
  reference: null,
  createdAt: "2026-01-01T12:00:00.000Z",
  updatedAt: "2026-02-02T12:00:00.000Z",
});
function deferred() {
  let resolve!: (notes: BookNoteResponse[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<BookNoteResponse[]>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
function view(
  bookKey = KEY,
  user: AuthContextValue["user"] = USER,
  loading = false,
) {
  return (
    <AuthContext
      value={{
        user,
        loading,
        sessionExpired: false,
        login: vi.fn(),
        register: vi.fn(),
        logout: vi.fn(),
      }}
    >
      <BookNotesSection bookKey={bookKey} onLogin={onLogin} />
    </AuthContext>
  );
}
beforeEach(() => {
  vi.mocked(getNotes).mockReset().mockResolvedValue([]);
  onLogin.mockReset();
  vi.mocked(createNote).mockReset();
  vi.mocked(updateNote).mockReset();
  vi.mocked(deleteNote).mockReset();
});

it("COL-08-T-4 waits for authentication and offers login", async () => {
  const { rerender } = render(view(KEY, null, true));
  expect(
    screen.queryByRole("region", { name: "My Notes" }),
  ).not.toBeInTheDocument();
  expect(getNotes).not.toHaveBeenCalled();
  rerender(view(KEY, null));
  expect(
    screen.getByText("Log in to view your notes for this book."),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("No notes yet for this book."),
  ).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.tab();
  expect(
    screen.getByRole("button", { name: "Log in to view notes" }),
  ).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onLogin).toHaveBeenCalledTimes(1);
  expect(getNotes).not.toHaveBeenCalled();
});

it("COL-08-T-4 shows private loading, empty, and saved-note states", async () => {
  const pending = deferred();
  vi.mocked(getNotes).mockReturnValueOnce(pending.promise);
  const { rerender } = render(view());
  const region = screen.getByRole("region", { name: "My Notes" });
  expect(region).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Loading your notes...");
  expect(screen.getByText("Only visible to you")).toBeInTheDocument();
  expect(
    screen.queryByText("No notes yet for this book."),
  ).not.toBeInTheDocument();
  await act(async () => pending.resolve([]));
  expect(region).toHaveAttribute("aria-busy", "false");
  expect(screen.getByText("No notes yet for this book.")).toBeInTheDocument();
  vi.mocked(getNotes).mockResolvedValueOnce([note(9), note(2)]);
  rerender(view("/works/OL2W"));
  const items = await screen.findAllByRole("listitem");
  expect(
    items.map((item) => item.querySelector(".book-note-text")?.textContent),
  ).toEqual(["Thought 9", "Thought 2"]);
  expect(getNotes).toHaveBeenLastCalledWith(
    "/works/OL2W",
    expect.any(AbortSignal),
  );
  expect(screen.getByRole("button", { name: "Add note" })).toBeEnabled();
});

it("COL-08-T-4 preserves note text, references, and update dates", async () => {
  const content = "  <b>Not HTML</b>\n\tAnother thought  ";
  const reference = " Page 42\nChapter 3 ";
  const first = { ...note(1, content), reference };
  vi.mocked(getNotes).mockResolvedValue([first, note(2)]);
  render(view());
  const [card, otherCard] = await screen.findAllByRole("listitem");
  expect(card!.querySelector(".book-note-text")!.textContent).toBe(content);
  const referenceElement = card!.querySelector(".book-note-reference")!;
  expect(referenceElement.textContent).toBe(`Reference: ${reference}`);
  expect(
    referenceElement.querySelector(".book-note-reference-label"),
  ).toHaveTextContent("Reference:");
  expect(referenceElement.lastElementChild!.textContent).toBe(reference);
  expect(card!.querySelector("b")).toBeNull();
  expect(otherCard!.querySelector(".book-note-reference")).toBeNull();
  const time = card!.querySelector("time")!;
  expect(time).toHaveAttribute("datetime", first.updatedAt);
  expect(time.textContent).toBe(
    new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(first.updatedAt)),
  );
  expect(screen.queryByText(USER.email)).not.toBeInTheDocument();
});

it("COL-08-T-4 expands long notes independently without refetching", async () => {
  const exact = "😀".repeat(300);
  const long = `${exact}Z`;
  vi.mocked(getNotes).mockResolvedValue([
    note(1, exact),
    note(2, long),
    note(3, "x".repeat(301)),
  ]);
  render(view());
  const cards = await screen.findAllByRole("listitem");
  expect(cards[0]!.querySelector(".book-note-text")!.textContent).toBe(exact);
  expect(
    within(cards[0]!).queryByRole("button", { name: /Show more/ }),
  ).not.toBeInTheDocument();
  const button = within(cards[1]!).getByRole("button", {
    name: "Show more of note 2",
  });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(
    document.getElementById(button.getAttribute("aria-controls")!)!.textContent,
  ).toBe(`${exact}…`);
  const user = userEvent.setup();
  await user.tab(); // Add note
  await user.tab(); // Edit the short note
  await user.tab(); // Delete the short note
  await user.tab(); // Expand the next note
  expect(button).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(cards[1]!.querySelector(".book-note-text")!.textContent).toBe(long);
  expect(
    within(cards[2]!).getByRole("button", { name: "Show more of note 3" }),
  ).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{Enter}");
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(cards[1]!.querySelector(".book-note-text")!.textContent).toBe(
    `${exact}…`,
  );
  expect(getNotes).toHaveBeenCalledTimes(1);
});

it.each([{ notes: [] }, { notes: [note(1)] }])(
  "COL-08-T-4 retries failed notes requests (%j)",
  async ({ notes: result }) => {
    vi.mocked(getNotes).mockRejectedValueOnce(
      new Error("Private server details"),
    );
    const retry = deferred();
    vi.mocked(getNotes).mockReturnValueOnce(retry.promise);
    render(view());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your notes.",
    );
    expect(
      screen.queryByText("No notes yet for this book."),
    ).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.tab();
    expect(
      screen.getByRole("button", { name: "Retry loading notes" }),
    ).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading your notes...",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => retry.resolve(result));
    expect(
      screen.getByText(
        result.length ? "Thought 1" : "No notes yet for this book.",
      ),
    ).toBeInTheDocument();
    expect(getNotes).toHaveBeenCalledTimes(2);
  },
);

it("COL-08-T-4 discards obsolete notes on book and user changes", async () => {
  const oldBook = deferred();
  const oldUser = deferred();
  vi.mocked(getNotes)
    .mockReturnValueOnce(oldBook.promise)
    .mockReturnValueOnce(oldUser.promise)
    .mockResolvedValueOnce([note(3, "Current account")]);
  const { rerender } = render(view());
  const oldBookSignal = vi.mocked(getNotes).mock.calls[0]![1]!;
  rerender(view("/works/OL2W"));
  const oldUserSignal = vi.mocked(getNotes).mock.calls[1]![1]!;
  expect(oldBookSignal.aborted).toBe(true);
  rerender(view("/works/OL2W", OTHER));
  expect(oldUserSignal.aborted).toBe(true);
  expect(await screen.findByText("Current account")).toBeInTheDocument();
  await act(async () => {
    oldBook.resolve([note(1, "Old book")]);
    oldUser.reject(new Error("Old error"));
  });
  expect(screen.queryByText("Old book")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText("Current account")).toBeInTheDocument();
  rerender(view("/works/OL2W", null));
  expect(screen.queryByText("Current account")).not.toBeInTheDocument();
});

it("COL-08-T-4 clears visible notes and expansion immediately for new contexts", async () => {
  const content = "x".repeat(301);
  vi.mocked(getNotes).mockResolvedValue([note(1, content)]);
  const { rerender } = render(view());
  await userEvent.click(
    await screen.findByRole("button", { name: "Show more of note 1" }),
  );
  expect(
    screen.getByRole("button", { name: "Show less of note 1" }),
  ).toHaveAttribute("aria-expanded", "true");
  const pending = deferred();
  vi.mocked(getNotes).mockReturnValueOnce(pending.promise);
  rerender(view(KEY, OTHER));
  expect(screen.queryByText(content)).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toBeInTheDocument();
  await act(async () => pending.resolve([note(1, content)]));
  expect(
    screen.getByRole("button", { name: "Show more of note 1" }),
  ).toHaveAttribute("aria-expanded", "false");
});

it("COL-08-T-4 aborts pending requests on sign-out and unmount", async () => {
  for (const action of ["sign-out", "unmount"]) {
    const pending = deferred();
    vi.mocked(getNotes).mockReturnValueOnce(pending.promise);
    const { rerender, unmount } = render(view());
    const signal = vi.mocked(getNotes).mock.lastCall![1]!;
    if (action === "sign-out") rerender(view(KEY, null));
    else unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve([note(1, "Obsolete private note")]));
    expect(screen.queryByText("Obsolete private note")).not.toBeInTheDocument();
    unmount();
  }
});

it("COL-08-T-4 clears notes through existing 401 session handling", async () => {
  const actual =
    await vi.importActual<typeof import("../api/notes")>("../api/notes");
  vi.mocked(getNotes).mockImplementation(actual.getNotes);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/auth/me") return jsonResponse({ user: USER });
      return jsonResponse({ error: "Not logged in" }, 401);
    }),
  );
  render(
    <AuthProvider>
      <BookNotesSection bookKey={KEY} onLogin={onLogin} />
    </AuthProvider>,
  );
  expect(
    await screen.findByRole("button", { name: "Log in to view notes" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  expect(
    screen.queryByText("No notes yet for this book."),
  ).not.toBeInTheDocument();
});

function pendingMutation<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function openNewNote() {
  render(view());
  await screen.findByText("No notes yet for this book.");
  await userEvent.click(screen.getByRole("button", { name: "Add note" }));
  return screen.getByRole("textbox", { name: "Note" });
}

it("COL-08-T-3 opens forms only for authenticated loaded notes", async () => {
  const pending = deferred();
  vi.mocked(getNotes).mockReturnValueOnce(pending.promise);
  const { rerender } = render(view());
  expect(screen.getByRole("button", { name: "Add note" })).toBeDisabled();
  await act(async () => pending.reject(new Error("down")));
  expect(screen.getByRole("button", { name: "Add note" })).toBeDisabled();
  rerender(view(KEY, null));
  expect(
    screen.queryByRole("button", { name: "Add note" }),
  ).not.toBeInTheDocument();
  const full = "x".repeat(301);
  vi.mocked(getNotes).mockResolvedValueOnce([
    { ...note(1, full), reference: "Page 7" },
    note(2),
  ]);
  rerender(view());
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit note 1" }),
  );
  expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue(full);
  expect(screen.getByRole("textbox", { name: "Note" })).toHaveFocus();
  expect(
    screen.getByRole("textbox", { name: "Page or chapter (optional)" }),
  ).toHaveValue("Page 7");
  expect(screen.getByText("301 / 10,000")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Add note" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit note 2" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Edit note 1" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Add note" })).toBeEnabled();
  expect(updateNote).not.toHaveBeenCalled();
});

it("COL-08-T-3 validates and cancels drafts with live code-point counters", async () => {
  const textarea = await openNewNote();
  expect(
    screen.queryByRole("button", { name: "Add note" }),
  ).not.toBeInTheDocument();
  const reference = screen.getByRole("textbox", {
    name: "Page or chapter (optional)",
  });
  expect(textarea).toHaveFocus();
  expect(screen.getByText("0 / 10,000")).toBeInTheDocument();
  expect(screen.getByText("0 / 100")).toBeInTheDocument();
  expect(screen.queryByText("Enter a note.")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Save note" }));
  expect(textarea).toHaveAccessibleDescription(/Enter a note/);
  const user = userEvent.setup();
  await user.click(textarea);
  await user.paste("😀".repeat(10001));
  expect(textarea).toHaveValue("😀".repeat(10001));
  expect(screen.getByText("10,001 / 10,000")).toHaveClass("note-counter--over");
  await user.click(reference);
  await user.paste("😀".repeat(101));
  expect(reference).toHaveValue("😀".repeat(101));
  expect(screen.getByText("101 / 100")).toHaveClass("note-counter--over");
  await user.click(screen.getByRole("button", { name: "Save note" }));
  expect(
    screen.getByText("Your note exceeds the character limit."),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Your reference exceeds the character limit."),
  ).toBeInTheDocument();
  fireEvent.change(reference, { target: { value: " ".repeat(101) } });
  expect(
    screen.getByText("Your reference exceeds the character limit."),
  ).toBeInTheDocument();
  expect(createNote).not.toHaveBeenCalled();
  fireEvent.change(textarea, { target: { value: "😀".repeat(10000) } });
  fireEvent.change(reference, { target: { value: "😀".repeat(100) } });
  expect(screen.getByText("10,000 / 10,000")).not.toHaveClass(
    "note-counter--over",
  );
  expect(screen.getByText("100 / 100")).not.toHaveClass("note-counter--over");
  fireEvent.change(textarea, { target: { value: "bad\0text" } });
  await user.click(screen.getByRole("button", { name: "Save note" }));
  expect(
    screen.getByText("Your note contains unsupported characters."),
  ).toBeInTheDocument();
  fireEvent.change(textarea, { target: { value: "Valid thought" } });
  fireEvent.change(reference, { target: { value: "bad\0reference" } });
  expect(reference).toHaveAccessibleDescription(
    /Your reference contains unsupported characters/,
  );
  await user.clear(textarea);
  expect(screen.getByText("0 / 10,000")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Add note" })).toHaveFocus();
  expect(createNote).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Add note" }));
  expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("");
});

it("COL-08-T-3 creates and edits saved cards without reloading", async () => {
  const saved = note(42, "  Written thought\nSecond line  ");
  vi.mocked(createNote).mockResolvedValueOnce(saved);
  const textarea = await openNewNote();
  fireEvent.change(textarea, { target: { value: saved.content } });
  fireEvent.change(
    screen.getByRole("textbox", { name: "Page or chapter (optional)" }),
    { target: { value: " \t " } },
  );
  await userEvent.click(screen.getByRole("button", { name: "Save note" }));
  expect(await screen.findByText("Note saved.")).toBeInTheDocument();
  expect(createNote).toHaveBeenCalledExactlyOnceWith(
    KEY,
    saved.content,
    null,
    expect.any(AbortSignal),
  );
  expect(screen.getByRole("button", { name: "Edit note 42" })).toHaveFocus();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  const updated = {
    ...saved,
    content: "Revised",
    reference: " Page 9 ",
    updatedAt: "2026-03-03T12:00:00.000Z",
  };
  vi.mocked(updateNote).mockResolvedValueOnce(updated);
  await userEvent.click(screen.getByRole("button", { name: "Edit note 42" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), {
    target: { value: "Revised" },
  });
  fireEvent.change(
    screen.getByRole("textbox", { name: "Page or chapter (optional)" }),
    { target: { value: " Page 9 " } },
  );
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
  expect(updateNote).toHaveBeenCalledExactlyOnceWith(
    42,
    { content: "Revised", reference: " Page 9 " },
    expect.any(AbortSignal),
  );
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("Revised")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit note 42" })).toHaveFocus();
  expect(screen.getByRole("listitem").querySelector("time")).toHaveAttribute(
    "datetime",
    updated.updatedAt,
  );
  expect(getNotes).toHaveBeenCalledTimes(1);
});

it("COL-08-T-3 retains drafts on failures and prevents duplicate saves", async () => {
  const pending = pendingMutation<BookNoteResponse>();
  vi.mocked(createNote)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(note(1, "Draft"));
  const textarea = await openNewNote();
  fireEvent.change(textarea, { target: { value: "Draft" } });
  const form = screen.getByRole("form", { name: "New note" });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(createNote).toHaveBeenCalledTimes(1);
  expect(textarea).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  await act(async () =>
    pending.reject(new Error("Could not save your note. Please try again.")),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not save your note.",
  );
  expect(textarea).toHaveValue("Draft");
  expect(textarea).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "Save note" }));
  expect(await screen.findByText("Note saved.")).toBeInTheDocument();
  expect(createNote).toHaveBeenCalledTimes(2);
});

it("COL-08-T-3 confirms deletion and preserves notes on failures", async () => {
  vi.mocked(getNotes).mockResolvedValueOnce([note(1), note(2)]);
  render(view());
  await userEvent.click(
    await screen.findByRole("button", { name: "Delete note 1" }),
  );
  expect(deleteNote).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Delete note 1" })).toHaveFocus();
  const pending = pendingMutation<void>();
  vi.mocked(deleteNote)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(undefined);
  await userEvent.click(screen.getByRole("button", { name: "Delete note 1" }));
  const confirm = screen.getByRole("button", {
    name: "Delete note",
  });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(deleteNote).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  await act(async () =>
    pending.reject(new Error("Could not delete your note. Please try again.")),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not delete your note.",
  );
  await userEvent.click(screen.getByRole("button", { name: "Delete note" }));
  expect(await screen.findByText("Note deleted.")).toBeInTheDocument();
  expect(screen.getByRole("listitem")).toHaveTextContent("Thought 2");
  expect(screen.getByRole("region", { name: "My Notes" })).toHaveFocus();
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "Add note" })).toHaveFocus();
  await userEvent.click(screen.getByRole("button", { name: "Delete note 2" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete note" }));
  expect(
    await screen.findByText("No notes yet for this book."),
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "My Notes" })).toHaveFocus();
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "Add note" })).toHaveFocus();
});

it("COL-08-T-3 discards obsolete mutation results", async () => {
  const pending = pendingMutation<BookNoteResponse>();
  vi.mocked(createNote).mockReturnValueOnce(pending.promise);
  const { rerender } = render(view());
  await screen.findByText("No notes yet for this book.");
  await userEvent.click(screen.getByRole("button", { name: "Add note" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), {
    target: { value: "Old draft" },
  });
  await userEvent.click(screen.getByRole("button", { name: "Save note" }));
  const signal = vi.mocked(createNote).mock.lastCall![3]!;
  rerender(view(KEY, OTHER));
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(note(1, "Old draft")));
  expect(screen.queryByText("Old draft")).not.toBeInTheDocument();
  expect(screen.queryByText("Note saved.")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

it("COL-08-T-3 clears references and reorders edited notes by server timestamps", async () => {
  vi.mocked(getNotes).mockResolvedValueOnce([
    { ...note(2), reference: "Page 2" },
    { ...note(1), reference: "Page 1" },
  ]);
  const updated = {
    ...note(1, "New first"),
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
  vi.mocked(updateNote).mockResolvedValueOnce(updated);
  render(view());
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit note 1" }),
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Page or chapter (optional)" }),
    { target: { value: "" } },
  );
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Changes saved.");
  expect(updateNote).toHaveBeenCalledWith(
    1,
    { content: "Thought 1", reference: null },
    expect.any(AbortSignal),
  );
  expect(
    screen.getAllByRole("listitem").map((card) => card.dataset.noteId),
  ).toEqual(["1", "2"]);
  expect(
    screen.getAllByRole("listitem")[0]!.querySelector(".book-note-reference"),
  ).toBeNull();
  expect(getNotes).toHaveBeenCalledOnce();
});

it("COL-08-T-3 retains saved notes and edited drafts after a missing-note error", async () => {
  vi.mocked(getNotes).mockResolvedValueOnce([note(1)]);
  const missing =
    "This note could not be found. Reload the page to refresh your notes.";
  vi.mocked(updateNote).mockRejectedValueOnce(new Error(missing));
  vi.mocked(deleteNote).mockRejectedValueOnce(new Error(missing));
  render(view());
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit note 1" }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), {
    target: { value: "Keep this draft" },
  });
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(missing);
  expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue(
    "Keep this draft",
  );
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Thought 1")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Delete note 1" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete note" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(missing);
  expect(screen.getByText("Thought 1")).toBeInTheDocument();
  expect(screen.queryByText("Note deleted.")).not.toBeInTheDocument();
});

it.each(["book", "sign-out", "unmount"])(
  "COL-08-T-3 ignores obsolete deletion callbacks on %s",
  async (change) => {
    vi.mocked(getNotes).mockResolvedValue([note(1)]);
    const pending = pendingMutation<void>();
    vi.mocked(deleteNote).mockReturnValueOnce(pending.promise);
    const { rerender, unmount } = render(view());
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete note 1" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete note" }));
    const signal = vi.mocked(deleteNote).mock.lastCall![1]!;
    if (change === "book") rerender(view("/works/OL2W"));
    else if (change === "sign-out") rerender(view(KEY, null));
    else unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => pending.reject(new Error("Obsolete deletion error")));
    expect(
      screen.queryByText("Obsolete deletion error"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Note deleted.")).not.toBeInTheDocument();
  },
);

it("focuses the reference field when only the reference is invalid on submit", async () => {
  vi.mocked(getNotes).mockResolvedValue([]);
  render(view());

  await userEvent.click(
    await screen.findByRole("button", { name: "Add note" }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), {
    target: { value: "Valid note body" },
  });
  const reference = screen.getByRole("textbox", {
    name: "Page or chapter (optional)",
  });
  fireEvent.change(reference, { target: { value: "a".repeat(101) } });
  await userEvent.click(screen.getByRole("button", { name: "Save note" }));

  expect(reference).toHaveFocus();
  expect(
    screen.getByText("Your reference exceeds the character limit."),
  ).toBeInTheDocument();
});

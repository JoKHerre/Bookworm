import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { BookNoteResponse } from "../../shared/notes";
import { getNotes } from "../api/notes";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { AuthProvider } from "../auth/AuthContext";
import { jsonResponse } from "../test/renderWithProviders";
import BookNotesSection from "./BookNotesSection";

vi.mock("../api/notes", () => ({ getNotes: vi.fn() }));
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
  expect(
    screen.queryByRole("button", { name: /add|edit|delete/i }),
  ).not.toBeInTheDocument();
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
  expect(within(cards[0]!).queryByRole("button")).not.toBeInTheDocument();
  const button = within(cards[1]!).getByRole("button", {
    name: "Show more of note 2",
  });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(
    document.getElementById(button.getAttribute("aria-controls")!)!.textContent,
  ).toBe(`${exact}…`);
  const user = userEvent.setup();
  await user.tab();
  expect(button).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(cards[1]!.querySelector(".book-note-text")!.textContent).toBe(long);
  expect(within(cards[2]!).getByRole("button")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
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

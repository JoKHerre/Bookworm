import { ApiRequestError } from "../api/client";
import { act, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes, useLocation, useNavigate } from "react-router";
import { AuthContext, useAuth } from "../auth/useAuth";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AvailabilityResponse } from "../../shared/availability";
import type { BookDetails, SimilarBooksResponse } from "../../shared/books";
import {
  addBookToCollection,
  listCollectionsForBook,
} from "../api/collections";
import {
  getBookAvailability,
  getBookDetails,
  getBookISBNs,
  getSimilarBooks,
  searchLibraryByTitle,
} from "../api/books";
import { getRatings, saveRating } from "../api/ratings";
import { getNotes } from "../api/notes";
import type { AuthLocationState } from "../routes";
import { jsonResponse, renderWithProviders } from "../test/renderWithProviders";
import BookDetailsPage from "./BookDetailsPage";

vi.mock("../api/collections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/collections")>()),
  listCollectionsForBook: vi.fn(),
  addBookToCollection: vi.fn(),
}));
vi.mock("../api/books");
vi.mock("../api/ratings");
vi.mock("../api/notes");

const BOOK: BookDetails = {
  key: "/works/OL1W",
  title: "Dune",
  authors: ["Frank Herbert"],
  description: "A desert planet.",
  covers: [42],
  tags: ["fiction", "space"],
};
const USER = { id: 1, email: "a@b.co" };
const NOT_FOUND: AvailabilityResponse = {
  status: "not_found",
  availability: null,
  reason: "no_match",
};

function LoginDestination() {
  const location = useLocation();
  return (
    <p>
      Login page, back to{" "}
      {(location.state as AuthLocationState | null)?.from?.pathname}
      {(location.state as AuthLocationState | null)?.from?.hash}
    </p>
  );
}

function renderDetails(
  options: { user?: typeof USER | null; state?: unknown } = {},
) {
  return renderWithProviders(
    <Routes>
      <Route path="/books/*" element={<BookDetailsPage />} />
      <Route path="/login" element={<LoginDestination />} />
      <Route path="/search" element={<p>Search page</p>} />
    </Routes>,
    {
      route: { pathname: "/books/works/OL1W", state: options.state },
      user: options.user ?? null,
    },
  );
}

describe("BookDetailsPage", () => {
  beforeEach(() => {
    vi.mocked(getNotes).mockReset().mockResolvedValue([]);
    vi.mocked(listCollectionsForBook).mockResolvedValue([]);
    vi.mocked(addBookToCollection).mockImplementation(async (_id, bookKey) => ({
      id: 9,
      bookKey,
      readingStatus: "to_be_read",
      createdAt: "2026-01-01",
    }));
    vi.mocked(getBookDetails).mockResolvedValue(BOOK);
    vi.mocked(getBookAvailability).mockResolvedValue(NOT_FOUND);
    vi.mocked(searchLibraryByTitle).mockResolvedValue({ results: [] });
    vi.mocked(getRatings).mockResolvedValue([]);
    vi.mocked(saveRating).mockResolvedValue({
      bookKey: "/works/OL1W",
      rating: 4,
    });
    vi.mocked(getBookISBNs).mockRejectedValue(new Error("unused"));
    vi.mocked(getSimilarBooks).mockReset().mockResolvedValue({ books: [] });
  });

  it("COL-08-T-4 integrates notes for the resolved book", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ books: [] })),
    );
    vi.mocked(getBookDetails).mockImplementation(async () => ({
      ...BOOK,
      key: "/works/OL9W",
    }));
    vi.mocked(getNotes).mockResolvedValue([
      {
        id: 1,
        bookKey: "/works/OL9W",
        content: "Saved thought",
        reference: null,
        createdAt: "2026-01-01T12:00:00.000Z",
        updatedAt: "2026-01-01T12:00:00.000Z",
      },
    ]);
    renderDetails({ user: USER });
    expect(await screen.findByText("Saved thought")).toBeInTheDocument();
    expect(getNotes).toHaveBeenCalledExactlyOnceWith(
      "/works/OL9W",
      expect.any(AbortSignal),
    );
    const notes = screen.getByRole("region", { name: "My Notes" });
    const tags = screen.getByRole("heading", { name: "Tags" });
    const availability = screen.getByRole("heading", {
      name: "Library Availability",
    });
    expect(
      tags.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      notes.compareDocumentPosition(availability) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Save to My Library" }),
    ).toBeInTheDocument();
  });

  it("COL-08-T-4 does not request notes for loading or failed book details", async () => {
    let reject!: (error: Error) => void;
    vi.mocked(getBookDetails).mockReturnValue(
      new Promise((_resolve, rej) => {
        reject = rej;
      }),
    );
    renderDetails({ user: USER });
    expect(
      screen.queryByRole("region", { name: "My Notes" }),
    ).not.toBeInTheDocument();
    expect(getNotes).not.toHaveBeenCalled();
    await act(async () => reject(new Error("Book not found")));
    expect(await screen.findByText("Book not found")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "My Notes" }),
    ).not.toBeInTheDocument();
    expect(getNotes).not.toHaveBeenCalled();
  });

  it("COL-08-T-4 keeps book content usable when notes fail", async () => {
    vi.mocked(getNotes).mockRejectedValue(new Error("Notes unavailable"));
    renderDetails({ user: USER });
    const notes = await screen.findByRole("region", { name: "My Notes" });
    expect(await within(notes).findByRole("alert")).toHaveTextContent(
      "Could not load your notes.",
    );
    expect(screen.getByText("A desert planet.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save to My Library" }),
    ).toBeEnabled();
    await userEvent.click(screen.getByRole("radio", { name: "4 stars" }));
    expect(await screen.findByText("Rating saved.")).toBeInTheDocument();
  });

  it("COL-08-T-4 returns to the book after notes login", async () => {
    renderDetails();
    await userEvent.click(
      await screen.findByRole("button", { name: "Log in to view notes" }),
    );
    expect(
      screen.getByText("Login page, back to /books/works/OL1W"),
    ).toBeInTheDocument();
    expect(getNotes).not.toHaveBeenCalled();
  });

  it("COL-05-T-3 adds a book directly without a separate library save", async () => {
    vi.mocked(listCollectionsForBook).mockResolvedValue([
      {
        id: 7,
        name: "Favorites",
        createdAt: "2026-01-01",
        bookCount: 0,
        containsBook: false,
      },
    ]);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ books: [] }));
    vi.stubGlobal("fetch", fetchMock);
    renderDetails({ user: USER });
    const picker = await screen.findByRole("combobox", { name: "Collection" });
    await userEvent.selectOptions(picker, "7");
    await userEvent.click(
      screen.getByRole("button", { name: "Add to collection" }),
    );
    expect(
      await screen.findByText(/Added “Dune” to “Favorites”/),
    ).toBeInTheDocument();
    expect(addBookToCollection).toHaveBeenCalledExactlyOnceWith(
      7,
      "/works/OL1W",
    );
    expect(fetchMock.mock.calls.every(([url]) => url === "/api/library")).toBe(
      true,
    );
    expect(screen.getByText("In your library")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save to My Library" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("A desert planet.")).toBeInTheDocument();
  });

  it("COL-05-T-3 adopts the saved book status returned by collection assignment", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ books: [] })),
    );
    vi.mocked(listCollectionsForBook).mockResolvedValue([
      {
        id: 7,
        name: "Favorites",
        createdAt: "2026-01-01",
        bookCount: 0,
        containsBook: false,
      },
    ]);
    vi.mocked(addBookToCollection).mockResolvedValue({
      id: 9,
      bookKey: BOOK.key,
      readingStatus: "finished",
      createdAt: "2026-01-01",
    });
    renderDetails({ user: USER });
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Collection" }),
      "7",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Add to collection" }),
    );
    expect(await screen.findByText("In your library")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "In your library" }),
    ).toHaveValue("finished");
  });

  it("COL-05-T-3 keeps details and ratings usable when collection loading fails", async () => {
    vi.mocked(listCollectionsForBook).mockRejectedValue(
      new Error("Could not load collections"),
    );
    renderDetails({ user: USER });
    const panel = await screen.findByRole("region", { name: "Collections" });
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "Could not load collections",
    );
    expect(screen.getByText("A desert planet.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save to My Library" }),
    ).toBeEnabled();
    await userEvent.click(screen.getByRole("radio", { name: "4 stars" }));
    expect(await screen.findByText("Rating saved.")).toBeInTheDocument();
  });

  it("COL-05-T-3 asks signed-out users to log in without requesting private data", async () => {
    renderDetails();
    await userEvent.click(
      await screen.findByRole("button", { name: "Log in to organize" }),
    );
    expect(
      screen.getByText("Login page, back to /books/works/OL1W"),
    ).toBeInTheDocument();
    expect(listCollectionsForBook).not.toHaveBeenCalled();
    expect(addBookToCollection).not.toHaveBeenCalled();
  });

  it("COL-05-T-3 keeps the book return destination after an expired session", async () => {
    vi.mocked(listCollectionsForBook).mockRejectedValue(
      new ApiRequestError(
        401,
        "Your session has expired. Please log in again.",
      ),
    );
    const { auth } = renderDetails({ user: USER });
    await userEvent.click(
      await screen.findByRole("button", { name: "Log in again" }),
    );
    expect(
      await screen.findByText("Login page, back to /books/works/OL1W"),
    ).toBeInTheDocument();
    expect(auth.logout).toHaveBeenCalledOnce();
  });

  it("COL-05-T-3 resets membership and selection when navigating between books", async () => {
    function BookNavigation() {
      const navigate = useNavigate();
      return (
        <>
          <button
            type="button"
            onClick={() => void navigate("/books/works/OL2W")}
          >
            Next book
          </button>
          <BookDetailsPage />
        </>
      );
    }
    vi.mocked(getBookDetails).mockImplementation(async (key) => ({
      ...BOOK,
      key,
      title: key === BOOK.key ? "Dune" : "Emma",
    }));
    vi.mocked(listCollectionsForBook).mockResolvedValue([
      {
        id: 7,
        name: "Favorites",
        createdAt: "2026-01-01",
        bookCount: 0,
        containsBook: false,
      },
    ]);
    renderWithProviders(
      <Routes>
        <Route path="/books/*" element={<BookNavigation />} />
      </Routes>,
      { route: "/books/works/OL1W", user: USER },
    );
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Collection" }),
      "7",
    );
    await userEvent.click(screen.getByRole("button", { name: "Next book" }));
    const picker = await screen.findByRole("combobox", { name: "Collection" });
    expect(picker).toHaveValue("");
    await userEvent.selectOptions(picker, "7");
    await userEvent.click(
      screen.getByRole("button", { name: "Add to collection" }),
    );
    expect(await screen.findByText(/Added “Emma”/)).toBeInTheDocument();
    expect(addBookToCollection).toHaveBeenCalledExactlyOnceWith(
      7,
      "/works/OL2W",
    );
  });

  it("COL-05-T-3 clears private membership when changing accounts or signing out", async () => {
    function AccountSwitch() {
      const auth = useAuth();
      const [user, setUser] = useState<typeof USER | null>(USER);
      return (
        <AuthContext value={{ ...auth, user }}>
          <button
            type="button"
            onClick={() => setUser({ id: 2, email: "second@example.test" })}
          >
            Change account
          </button>
          <button type="button" onClick={() => setUser(null)}>
            Sign out
          </button>
          <BookDetailsPage />
        </AuthContext>
      );
    }
    vi.mocked(listCollectionsForBook)
      .mockResolvedValueOnce([
        {
          id: 7,
          name: "Private collection",
          createdAt: "2026-01-01",
          bookCount: 1,
          containsBook: true,
        },
      ])
      .mockResolvedValueOnce([]);
    renderWithProviders(
      <Routes>
        <Route path="/books/*" element={<AccountSwitch />} />
      </Routes>,
      { route: "/books/works/OL1W", user: USER },
    );
    expect(
      await screen.findByRole("option", {
        name: "Private collection — Already added",
      }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Change account" }),
    );
    expect(await screen.findByText(/No collections yet/)).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Private collection/ }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(
      screen.getByRole("button", { name: "Log in to organize" }),
    ).toBeInTheDocument();
    expect(listCollectionsForBook).toHaveBeenCalledTimes(2);
  });

  it("TST-01-T-1 details page shows the book", async () => {
    renderDetails();
    expect(
      await screen.findByRole("heading", { name: "Dune", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Frank Herbert")).toBeInTheDocument();
    expect(screen.getByText("A desert planet.")).toBeInTheDocument();
    expect(screen.getByText("space")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Cover of Dune" })).toHaveAttribute(
      "src",
      "https://covers.openlibrary.org/b/id/42-L.jpg",
    );
    expect(getBookDetails).toHaveBeenCalledWith(
      "/works/OL1W",
      expect.anything(),
      true,
    );
  });

  it("TST-01-T-1 details page handles a missing summary and tags", async () => {
    vi.mocked(getBookDetails).mockResolvedValue({
      ...BOOK,
      description: undefined,
      tags: [],
    });
    renderDetails();
    await screen.findByText("Library Availability");
    expect(screen.queryByText("Summary")).not.toBeInTheDocument();
    expect(screen.queryByText("Tags")).not.toBeInTheDocument();
  });

  it("TST-01-T-1 details page reads a summary object", async () => {
    vi.mocked(getBookDetails).mockResolvedValue({
      ...BOOK,
      description: { value: "From an object." },
    });
    renderDetails();
    expect(await screen.findByText("From an object.")).toBeInTheDocument();
  });

  it("details page shows a Markdown summary as plain paragraphs", async () => {
    vi.mocked(getBookDetails).mockResolvedValue({
      ...BOOK,
      description:
        "**Book Two** of the saga.\r\n\r\nPaul rules.\r\n\r\n----------\r\nAlso contained in:\r\n- [Omnibus](https://openlibrary.org/works/OL2W)",
    });
    renderDetails();
    const summary = await screen.findByRole("heading", { name: "Summary" });
    const paragraphs = within(summary.parentElement!).getAllByText(/./, {
      selector: "p",
    });
    expect(paragraphs.map((p) => p.textContent)).toEqual([
      "Book Two of the saga.",
      "Paul rules.",
    ]);
  });

  it("TST-01-T-1 details page shows a load error", async () => {
    vi.mocked(getBookDetails).mockRejectedValue(new Error("Book not found"));
    renderDetails();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Book not found",
    );
    expect(screen.queryByText("Summary")).not.toBeInTheDocument();
  });

  it("details page moves to the key a merged book now uses", async () => {
    vi.mocked(getBookDetails).mockImplementation((key) =>
      Promise.resolve({ ...BOOK, key: "/works/OL9W", title: `Dune at ${key}` }),
    );
    renderDetails({ state: { backLabel: "Back to Search" } });

    expect(
      await screen.findByRole("heading", { name: "Dune at /works/OL9W" }),
    ).toBeInTheDocument();
    expect(getBookDetails).toHaveBeenLastCalledWith(
      "/works/OL9W",
      expect.anything(),
      expect.anything(),
    );
    expect(
      screen.getByRole("button", { name: "Back to Search" }),
    ).toBeInTheDocument();
  });

  it("details page shows only the error when the book can't load", async () => {
    vi.mocked(getBookDetails).mockRejectedValue(
      new Error("Unable to retrieve book details"),
    );
    renderDetails();
    expect(
      await screen.findByRole("heading", {
        name: "We couldn’t load this book",
        level: 1,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to retrieve book details",
    );
    expect(screen.queryByText("Unknown author")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save to My Library" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Your rating")).not.toBeInTheDocument();
  });

  it("details page keeps the search result when the book can't load", async () => {
    vi.mocked(getBookDetails).mockRejectedValue(
      new Error("Unable to retrieve book details"),
    );
    renderDetails({
      state: {
        searchBook: {
          key: "/works/OL1W",
          title: "Dune",
          author_name: ["Frank Herbert"],
        },
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to retrieve book details",
    );
    expect(
      screen.getByRole("heading", { name: "Dune", level: 1 }),
    ).toBeInTheDocument();
  });

  it("TST-01-T-1 details page uses the search result it came from", async () => {
    renderDetails({
      state: {
        backLabel: "Back to Search",
        searchBook: {
          key: "/works/OL1W",
          title: "Dune (search)",
          author_name: ["F. Herbert"],
        },
      },
    });
    expect(screen.getByText("F. Herbert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Back to Search" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(getBookDetails).toHaveBeenCalledWith(
        "/works/OL1W",
        expect.anything(),
        false,
      ),
    );
  });

  it("TST-01-T-1 details page goes back to search without history", async () => {
    renderDetails();
    await userEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(screen.getByText("Search page")).toBeInTheDocument();
  });

  describe("signed out", () => {
    it("TST-01-T-1 details page saves after signed-out users log in", async () => {
      renderDetails();
      await userEvent.click(
        await screen.findByRole("button", { name: "Save to My Library" }),
      );
      expect(
        screen.getByText("Login page, back to /books/works/OL1W"),
      ).toBeInTheDocument();
    });

    it("TST-01-T-1 details page rates after signed-out users log in", async () => {
      renderDetails();
      await userEvent.click(
        await screen.findByRole("radio", { name: "4 stars" }),
      );
      expect(
        screen.getByText("Login page, back to /books/works/OL1W"),
      ).toBeInTheDocument();
      expect(saveRating).not.toHaveBeenCalled();
    });
  });

  describe("signed in", () => {
    const SAVED = {
      id: 7,
      bookKey: "/works/OL1W",
      readingStatus: "to_be_read",
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    // GET /api/library answers with `library`; the save answers with `status`
    function stubLibrary(
      status: number,
      body: unknown,
      library: { books: unknown[] } = { books: [] },
    ) {
      const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
        Promise.resolve(
          init?.method === "POST"
            ? jsonResponse(body, status)
            : jsonResponse(library),
        ),
      );
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    }

    const save = () =>
      userEvent.click(
        screen.getByRole("button", { name: "Save to My Library" }),
      );

    async function renderSignedIn(state?: unknown) {
      renderDetails({ user: USER, state });
      await screen.findByRole("heading", { name: "Dune", level: 1 });
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Save to My Library" }),
        ).toBeEnabled(),
      );
    }

    it("TST-01-T-1 details page save shows the book as saved", async () => {
      const fetchMock = stubLibrary(201, SAVED);
      await renderSignedIn();
      await save();
      expect(
        await screen.findByRole("combobox", { name: "In your library" }),
      ).toHaveValue("to_be_read");
      expect(
        screen.queryByRole("button", { name: "Save to My Library" }),
      ).not.toBeInTheDocument();

      const post = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(post?.[0]).toBe("/api/library");
      expect(JSON.parse(post?.[1]?.body as string)).toEqual({
        bookKey: "/works/OL1W",
      });
    });

    it("TST-01-T-1 details page shows a book that is already saved", async () => {
      stubLibrary(201, SAVED, {
        books: [{ ...SAVED, readingStatus: "finished" }],
      });
      renderDetails({ user: USER });
      expect(
        await screen.findByRole("combobox", { name: "In your library" }),
      ).toHaveValue("finished");
    });

    it("TST-01-T-1 details page treats a 409 save as saved", async () => {
      const library = { books: [] as unknown[] };
      stubLibrary(409, {}, library);
      await renderSignedIn();
      library.books = [SAVED];
      await save();
      expect(
        await screen.findByRole("combobox", { name: "In your library" }),
      ).toBeInTheDocument();
    });

    it("TST-01-T-1 details page finishes a save started before login", async () => {
      const fetchMock = stubLibrary(201, SAVED);
      renderDetails({ user: USER, state: { pendingSave: "/works/OL1W" } });
      expect(
        await screen.findByRole("combobox", { name: "In your library" }),
      ).toBeInTheDocument();
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method === "POST"),
      ).toHaveLength(1);
    });

    it("TST-01-T-1 details page finishes a rating started before login", async () => {
      stubLibrary(201, SAVED);
      renderDetails({ user: USER, state: { pendingRating: 4 } });
      expect(await screen.findByText("Rating saved.")).toBeInTheDocument();
      expect(saveRating).toHaveBeenCalledTimes(1);
      expect(saveRating).toHaveBeenCalledWith("/works/OL1W", 4);
    });

    it.each([
      [401, {}, "Your session has expired. Please log in again."],
      [500, { error: "Database down" }, "Database down"],
      [500, null, "Could not save this book."],
    ])(
      "TST-01-T-1 details page save responds to status %i",
      async (status, body, message) => {
        stubLibrary(status, body);
        await renderSignedIn();
        await save();
        expect(await screen.findByText(message)).toBeInTheDocument();
      },
    );

    it("TST-01-T-1 details page save reports a network failure", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("down")));
      await renderSignedIn();
      await save();
      expect(
        await screen.findByText("Could not save this book."),
      ).toBeInTheDocument();
    });

    it("TST-01-T-1 details page shows the existing rating", async () => {
      vi.mocked(getRatings).mockResolvedValue([
        { bookKey: "/works/OL1W", rating: 3 },
        { bookKey: "/works/OL9W", rating: 5 },
      ]);
      await renderSignedIn();
      await waitFor(() =>
        expect(screen.getByRole("radio", { name: "3 stars" })).toBeChecked(),
      );
    });

    it("TST-01-T-1 details page saves a new rating", async () => {
      await renderSignedIn();
      await userEvent.click(screen.getByRole("radio", { name: "4 stars" }));
      expect(await screen.findByText("Rating saved.")).toBeInTheDocument();
      expect(saveRating).toHaveBeenCalledWith("/works/OL1W", 4);
      expect(screen.getByRole("radio", { name: "4 stars" })).toBeChecked();
    });

    it("TST-01-T-1 details page rolls back a failed rating", async () => {
      vi.mocked(getRatings).mockResolvedValue([
        { bookKey: "/works/OL1W", rating: 2 },
      ]);
      vi.mocked(saveRating).mockRejectedValue(new Error("Please sign in."));
      await renderSignedIn();
      await waitFor(() =>
        expect(screen.getByRole("radio", { name: "2 stars" })).toBeChecked(),
      );

      await userEvent.click(screen.getByRole("radio", { name: "5 stars" }));

      expect(await screen.findByText("Please sign in.")).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "2 stars" })).toBeChecked();
    });

    it("announces a failed rating as an alert and a saved one as a status", async () => {
      vi.mocked(saveRating)
        .mockRejectedValueOnce(new Error("Could not save your rating."))
        .mockResolvedValueOnce({ bookKey: "/works/OL1W", rating: 4 });
      await renderSignedIn();

      await userEvent.click(screen.getByRole("radio", { name: "5 stars" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not save your rating.",
      );

      await userEvent.click(screen.getByRole("radio", { name: "4 stars" }));
      expect(await screen.findByText("Rating saved.")).toHaveAttribute(
        "role",
        "status",
      );
    });

    it("sends one rating at a time", async () => {
      let finishSave!: () => void;
      vi.mocked(saveRating).mockImplementation(
        () =>
          new Promise((resolve) => {
            finishSave = () => resolve({ bookKey: "/works/OL1W", rating: 4 });
          }),
      );
      await renderSignedIn();

      await userEvent.click(screen.getByRole("radio", { name: "4 stars" }));
      expect(screen.getByRole("radio", { name: "5 stars" })).toBeDisabled();
      await userEvent.click(screen.getByRole("radio", { name: "5 stars" }));
      expect(saveRating).toHaveBeenCalledOnce();

      act(() => finishSave());
      expect(await screen.findByText("Rating saved.")).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "4 stars" })).toBeChecked();
    });
  });

  it("does not show one account's rating to the next account", async () => {
    function AccountSwitch() {
      const auth = useAuth();
      const [user, setUser] = useState<typeof USER | null>(USER);
      return (
        <AuthContext value={{ ...auth, user }}>
          <button
            type="button"
            onClick={() => setUser({ id: 2, email: "second@example.test" })}
          >
            Change account
          </button>
          <BookDetailsPage />
        </AuthContext>
      );
    }
    vi.mocked(getRatings)
      .mockResolvedValueOnce([{ bookKey: "/works/OL1W", rating: 3 }])
      .mockResolvedValueOnce([]);
    renderWithProviders(
      <Routes>
        <Route path="/books/*" element={<AccountSwitch />} />
      </Routes>,
      { route: "/books/works/OL1W", user: USER },
    );
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "3 stars" })).toBeChecked(),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Change account" }),
    );

    await waitFor(() => expect(getRatings).toHaveBeenCalledTimes(2));
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }
  });

  describe("similar books", () => {
    const recommendations: SimilarBooksResponse = {
      books: [
        {
          key: "/works/OL2W",
          title: "Foundation",
          author_name: ["Isaac Asimov"],
        },
        {
          key: "/works/OL3W",
          title: "A Wizard of Earthsea",
          author_name: ["Ursula K. Le Guin"],
        },
      ],
    };

    it("DIS-02-T-3 loads recommendations after the book details", async () => {
      let finishDetails: (book: BookDetails) => void = () => {};
      let finishRecommendations: (
        data: SimilarBooksResponse,
      ) => void = () => {};
      vi.mocked(getBookDetails).mockReturnValueOnce(
        new Promise((resolve) => {
          finishDetails = resolve;
        }),
      );
      vi.mocked(getSimilarBooks).mockReturnValueOnce(
        new Promise((resolve) => {
          finishRecommendations = resolve;
        }),
      );
      renderDetails();

      expect(getSimilarBooks).not.toHaveBeenCalled();
      expect(
        screen.queryByRole("region", { name: "Similar books" }),
      ).not.toBeInTheDocument();

      await act(async () => finishDetails(BOOK));
      const region = screen.getByRole("region", { name: "Similar books" });
      expect(within(region).getByRole("status")).toHaveTextContent(
        "Loading similar books...",
      );
      expect(getSimilarBooks).toHaveBeenCalledWith(
        BOOK.key,
        expect.any(AbortSignal),
      );

      await act(async () => finishRecommendations(recommendations));
      expect(
        within(region)
          .getAllByRole("button")
          .map((card) => card.getAttribute("aria-label")),
      ).toEqual([
        "View details for Foundation by Isaac Asimov",
        "View details for A Wizard of Earthsea by Ursula K. Le Guin",
      ]);
      expect(within(region).queryByRole("status")).not.toBeInTheDocument();
    });

    it("DIS-02-T-3 skips recommendations when book details fail", async () => {
      vi.mocked(getBookDetails).mockRejectedValueOnce(
        new Error("Book not found"),
      );
      renderDetails();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Book not found",
      );
      expect(getSimilarBooks).not.toHaveBeenCalled();
      expect(
        screen.queryByRole("region", { name: "Similar books" }),
      ).not.toBeInTheDocument();
    });

    it("DIS-02-T-3 shows an empty recommendation response", async () => {
      renderDetails();
      const region = await screen.findByRole("region", {
        name: "Similar books",
      });

      expect(
        await within(region).findByText("No similar books found."),
      ).toBeInTheDocument();
      expect(within(region).queryByRole("button")).not.toBeInTheDocument();
    });

    it("DIS-02-T-3 retries only the failed recommendations", async () => {
      let finishRetry: (data: SimilarBooksResponse) => void = () => {};
      vi.mocked(getSimilarBooks)
        .mockRejectedValueOnce(new Error("Upstream failed"))
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishRetry = resolve;
          }),
        );
      renderDetails();
      const region = await screen.findByRole("region", {
        name: "Similar books",
      });
      expect(await within(region).findByRole("alert")).toHaveTextContent(
        "Unable to load similar books.",
      );

      await userEvent.click(
        within(region).getByRole("button", { name: "Retry" }),
      );
      expect(within(region).getByRole("status")).toHaveTextContent(
        "Loading similar books...",
      );
      expect(within(region).queryByRole("alert")).not.toBeInTheDocument();
      expect(getSimilarBooks).toHaveBeenCalledTimes(2);
      expect(getSimilarBooks).toHaveBeenLastCalledWith(
        BOOK.key,
        expect.any(AbortSignal),
      );
      expect(getBookDetails).toHaveBeenCalledTimes(1);
      expect(getBookAvailability).toHaveBeenCalledTimes(1);
      expect(getBookISBNs).not.toHaveBeenCalled();
      expect(searchLibraryByTitle).toHaveBeenCalledTimes(2);

      await act(async () => finishRetry(recommendations));
      expect(
        within(region).getByRole("button", {
          name: "View details for Foundation by Isaac Asimov",
        }),
      ).toBeInTheDocument();
      expect(within(region).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(region).queryByRole("status")).not.toBeInTheDocument();
      expect(getBookDetails).toHaveBeenCalledTimes(1);
      expect(getBookAvailability).toHaveBeenCalledTimes(1);
      expect(getBookISBNs).not.toHaveBeenCalled();
      expect(searchLibraryByTitle).toHaveBeenCalledTimes(2);
    });

    it("DIS-02-T-3 opens a recommendation and returns with Back", async () => {
      vi.mocked(getBookDetails)
        .mockResolvedValueOnce(BOOK)
        .mockResolvedValueOnce({
          ...BOOK,
          key: "/works/OL2W",
          title: "Foundation",
          authors: ["Isaac Asimov"],
        });
      vi.mocked(getSimilarBooks)
        .mockResolvedValueOnce(recommendations)
        .mockReturnValueOnce(new Promise(() => {}));
      renderDetails();

      await userEvent.click(
        await screen.findByRole("button", {
          name: "View details for Foundation by Isaac Asimov",
        }),
      );
      expect(
        await screen.findByRole("heading", { name: "Foundation", level: 1 }),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(getSimilarBooks).toHaveBeenLastCalledWith(
          "/works/OL2W",
          expect.any(AbortSignal),
        ),
      );
      const region = screen.getByRole("region", { name: "Similar books" });
      expect(within(region).getByRole("status")).toHaveTextContent(
        "Loading similar books...",
      );
      expect(within(region).queryByRole("button")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(
        await screen.findByRole("heading", { name: "Dune", level: 1 }),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(getSimilarBooks).toHaveBeenLastCalledWith(
          BOOK.key,
          expect.any(AbortSignal),
        ),
      );
    });

    it.each(["success", "failure"])(
      "DIS-02-T-3 ignores late %s after changing books",
      async (outcome) => {
        let finishOld: () => void = () => {};
        let finishNew: (data: SimilarBooksResponse) => void = () => {};
        vi.mocked(getBookDetails)
          .mockResolvedValueOnce(BOOK)
          .mockResolvedValueOnce({
            ...BOOK,
            key: "/works/OL2W",
            title: "Foundation",
            authors: ["Isaac Asimov"],
          });
        vi.mocked(getSimilarBooks)
          .mockReturnValueOnce(
            new Promise((resolve, reject) => {
              finishOld = () => {
                if (outcome === "success") {
                  resolve({
                    books: [
                      { key: "/works/OL9W", title: "Old recommendation" },
                    ],
                  });
                } else {
                  reject(new Error("Late failure"));
                }
              };
            }),
          )
          .mockReturnValueOnce(
            new Promise((resolve) => {
              finishNew = resolve;
            }),
          );

        renderWithProviders(
          <>
            <Link to="/books/works/OL2W">Another book</Link>
            <Routes>
              <Route path="/books/*" element={<BookDetailsPage />} />
            </Routes>
          </>,
          { route: "/books/works/OL1W" },
        );
        await screen.findByRole("region", { name: "Similar books" });
        await waitFor(() => expect(getSimilarBooks).toHaveBeenCalledTimes(1));
        const oldSignal = vi.mocked(getSimilarBooks).mock.calls[0]?.[1];

        await userEvent.click(
          screen.getByRole("link", { name: "Another book" }),
        );
        await screen.findByRole("heading", { name: "Foundation", level: 1 });
        await waitFor(() => expect(getSimilarBooks).toHaveBeenCalledTimes(2));
        expect(oldSignal?.aborted).toBe(true);

        await act(async () => finishOld());
        const region = screen.getByRole("region", { name: "Similar books" });
        expect(within(region).getByRole("status")).toHaveTextContent(
          "Loading similar books...",
        );
        expect(within(region).queryByRole("alert")).not.toBeInTheDocument();
        expect(
          screen.queryByText("Old recommendation"),
        ).not.toBeInTheDocument();

        await act(async () =>
          finishNew({
            books: [{ key: "/works/OL3W", title: "Current recommendation" }],
          }),
        );
        expect(
          within(region).getByRole("button", {
            name: "View details for Current recommendation by Unknown author",
          }),
        ).toBeInTheDocument();
      },
    );

    it("DIS-02-T-3 aborts recommendations when leaving the page", async () => {
      vi.mocked(getSimilarBooks).mockReturnValueOnce(new Promise(() => {}));
      const { unmount } = renderDetails();
      await screen.findByRole("region", { name: "Similar books" });
      await waitFor(() => expect(getSimilarBooks).toHaveBeenCalledTimes(1));
      const signal = vi.mocked(getSimilarBooks).mock.calls[0]?.[1];
      expect(signal?.aborted).toBe(false);

      unmount();
      expect(signal?.aborted).toBe(true);
    });

    it("DIS-02-T-3 loads recommendations without waiting for availability or ISBNs", async () => {
      vi.mocked(getSimilarBooks).mockResolvedValueOnce(recommendations);
      vi.mocked(getBookAvailability).mockReturnValueOnce(new Promise(() => {}));
      vi.mocked(getBookISBNs).mockReturnValueOnce(new Promise(() => {}));
      renderDetails();

      expect(
        await screen.findByRole("button", {
          name: "View details for Foundation by Isaac Asimov",
        }),
      ).toBeInTheDocument();
      expect(screen.getByText("Checking library...")).toBeInTheDocument();
      expect(getBookISBNs).not.toHaveBeenCalled();

      await userEvent.click(
        screen.getByRole("heading", { name: "ISBNs", level: 2 }),
      );
      await waitFor(() => expect(getBookISBNs).toHaveBeenCalledTimes(1));
      expect(
        screen.getByRole("button", {
          name: "View details for Foundation by Isaac Asimov",
        }),
      ).toBeInTheDocument();
    });

    it("DIS-02-T-3 keeps availability and ISBNs usable while recommendations load", async () => {
      vi.mocked(getSimilarBooks).mockReturnValueOnce(new Promise(() => {}));
      vi.mocked(getBookISBNs).mockResolvedValueOnce({
        groups: {
          physical: { isbn_13: ["9780306406157"], isbn_10: [] },
          ebook: { isbn_13: [], isbn_10: [] },
          other: { isbn_13: [], isbn_10: [] },
        },
        pagination: {
          offset: 0,
          editionsChecked: 1,
          totalEditions: 1,
          nextOffset: null,
        },
      });
      renderDetails();

      expect(
        await screen.findByText(
          "No catalog match was found for the ISBNs checked.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByText("A desert planet.")).toBeInTheDocument();
      await userEvent.click(
        screen.getByRole("heading", { name: "ISBNs", level: 2 }),
      );
      expect(await screen.findByText("9780306406157")).toBeInTheDocument();
      const region = screen.getByRole("region", { name: "Similar books" });
      expect(within(region).getByRole("status")).toHaveTextContent(
        "Loading similar books...",
      );
    });
  });

  describe("library availability", () => {
    const section = () =>
      screen.findByRole("heading", { name: "Library Availability" });

    it("TST-01-T-1 details page shows branch availability", async () => {
      vi.mocked(getBookAvailability).mockResolvedValue({
        status: "matched",
        availability: {
          bibid: "123",
          title: "Dune (catalog)",
          author: "Herbert, Frank",
          format: "Book",
          branches: { Downtown: { available: 1, total: 3 } },
        },
      });
      renderDetails();
      await section();

      const link = await screen.findByRole("link", { name: "Dune (catalog)" });
      expect(link).toHaveAttribute("href", expect.stringContaining("cn=123"));
      expect(screen.getByText("Herbert, Frank · Book")).toBeInTheDocument();
      expect(
        screen.getByText("Downtown: 1 of 3 available"),
      ).toBeInTheDocument();
    });

    it("TST-01-T-1 details page explains a catalog record without branches", async () => {
      vi.mocked(getBookAvailability).mockResolvedValue({
        status: "matched",
        availability: { bibid: "123", title: "Dune", branches: {} },
      });
      renderDetails();
      expect(
        await screen.findByText(
          "Branch availability is not reported for this catalog record.",
        ),
      ).toBeInTheDocument();
    });

    it("TST-01-T-1 details page explains a missing catalog match", async () => {
      renderDetails();
      expect(
        await screen.findByText(
          "No catalog match was found for the ISBNs checked.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Retry" }),
      ).not.toBeInTheDocument();
    });

    it("TST-01-T-1 details page explains a book without ISBNs", async () => {
      vi.mocked(getBookAvailability).mockResolvedValue({
        status: "not_found",
        availability: null,
        reason: "no_isbns",
      });
      renderDetails();
      expect(
        await screen.findByText(/No ISBNs are available to check/),
      ).toBeInTheDocument();
    });

    it("TST-01-T-1 details page retries a timed-out availability check", async () => {
      vi.mocked(getBookAvailability)
        .mockResolvedValueOnce({
          status: "incomplete",
          availability: null,
          reason: "deadline",
        })
        .mockResolvedValueOnce(NOT_FOUND);
      renderDetails();
      expect(
        await screen.findByText(/took too long to finish/),
      ).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Retry" }));

      expect(
        await screen.findByText(
          "No catalog match was found for the ISBNs checked.",
        ),
      ).toBeInTheDocument();
      expect(getBookAvailability).toHaveBeenCalledTimes(2);
    });

    it("TST-01-T-1 details page shows an availability error", async () => {
      vi.mocked(getBookAvailability).mockRejectedValue(
        new Error("Catalog is down"),
      );
      renderDetails();
      await section();
      const region = screen
        .getByRole("heading", { name: "Library Availability" })
        .closest("section")!;
      expect(await within(region).findByRole("alert")).toHaveTextContent(
        "Catalog is down",
      );
      expect(
        within(region).getByRole("button", { name: "Retry" }),
      ).toBeInTheDocument();
    });
  });
});

it("COL-08-T-3 focuses the notes hash once after canonical book loading", async () => {
  const previous = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  );
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  try {
    vi.mocked(getBookDetails).mockImplementation(async () => ({
      ...BOOK,
      key: "/works/OL9W",
    }));
    vi.mocked(getNotes).mockResolvedValue([]);
    renderWithProviders(
      <Routes>
        <Route path="/books/*" element={<BookDetailsPage />} />
      </Routes>,
      {
        route: "/books/works/OL1W#my-notes",
        user: USER,
      },
    );
    const heading = await screen.findByRole("heading", { name: "My Notes" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute("id", "my-notes");
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(getNotes).toHaveBeenCalledWith(
      "/works/OL9W",
      expect.any(AbortSignal),
    );
    await screen.findByText("No notes yet for this book.");
    await userEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    if (previous)
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previous);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("COL-08-T-3 preserves the notes destination through login", async () => {
  vi.mocked(getBookDetails).mockResolvedValue(BOOK);
  renderWithProviders(
    <Routes>
      <Route path="/books/*" element={<BookDetailsPage />} />
      <Route path="/login" element={<LoginDestination />} />
    </Routes>,
    { route: "/books/works/OL1W#my-notes" },
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Log in to view notes" }),
  );
  expect(
    screen.getByText("Login page, back to /books/works/OL1W#my-notes"),
  ).toBeInTheDocument();
});

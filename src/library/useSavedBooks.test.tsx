import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SavedBook } from "../../shared/library";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { jsonResponse, renderWithProviders } from "../test/renderWithProviders";
import { useSavedBooks } from "./useSavedBooks";

afterEach(() => vi.unstubAllGlobals());

function Probe() {
  const { saved, busyKeys, errors, save, setReadingStatus, rememberSavedBook } =
    useSavedBooks();
  const ol1 = saved.get("/works/OL1W");
  return (
    <div>
      <p data-testid="keys">{[...saved.keys()].join(",") || "none"}</p>
      <p data-testid="status">{ol1?.readingStatus ?? "unsaved"}</p>
      <p data-testid="busy">{[...busyKeys].join(",") || "idle"}</p>
      <p data-testid="error">{errors["/works/OL1W"] ?? ""}</p>
      <button type="button" onClick={() => void save("/works/OL1W")}>
        Save OL1W
      </button>
      <button
        type="button"
        onClick={() => void setReadingStatus("/works/OL1W", "finished")}
      >
        Finish OL1W
      </button>
      <button
        type="button"
        onClick={() =>
          rememberSavedBook({
            id: 99,
            bookKey: "/works/OL1W",
            readingStatus: "currently_reading",
            createdAt: "2026-01-01",
          })
        }
      >
        Remember OL1W
      </button>
    </div>
  );
}

function LoginEcho() {
  const location = useLocation();
  return <p data-testid="login-state">{JSON.stringify(location.state)}</p>;
}

function renderWithUser(
  user: AuthContextValue["user"],
  initialEntries: Parameters<typeof MemoryRouter>[0]["initialEntries"] = ["/"],
) {
  const auth: AuthContextValue = {
    user,
    loading: false,
    sessionExpired: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  };
  return (
    <MemoryRouter initialEntries={initialEntries}>
      <AuthContext value={auth}>
        <Routes>
          <Route path="/login" element={<LoginEcho />} />
          <Route path="*" element={<Probe />} />
        </Routes>
      </AuthContext>
    </MemoryRouter>
  );
}

describe("useSavedBooks", () => {
  it("clears saved books on logout and isolates state across users", async () => {
    let activeUser = 1;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          books:
            activeUser === 1
              ? [
                  {
                    id: 1,
                    bookKey: "/works/OL1W",
                    readingStatus: "to_be_read",
                    createdAt: "2026-01-01",
                  },
                ]
              : [
                  {
                    id: 2,
                    bookKey: "/works/OL2W",
                    readingStatus: "finished",
                    createdAt: "2026-01-02",
                  },
                ],
        }),
      ),
    );

    const { rerender } = render(renderWithUser({ id: 1, email: "a@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("keys")).toHaveTextContent("/works/OL1W"),
    );

    rerender(renderWithUser(null));
    expect(screen.getByTestId("keys")).toHaveTextContent("none");

    activeUser = 2;
    rerender(renderWithUser({ id: 2, email: "b@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("keys")).toHaveTextContent("/works/OL2W"),
    );
    expect(screen.getByTestId("keys")).not.toHaveTextContent(/OL1W/);
  });

  it("updates reading status optimistically and rolls back with error on failure", async () => {
    let resolvePatch!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return new Promise<Response>((resolve) => {
            resolvePatch = resolve;
          });
        }
        return Promise.resolve(
          jsonResponse({
            books: [
              {
                id: 10,
                bookKey: "/works/OL1W",
                readingStatus: "to_be_read",
                createdAt: "2026-01-01",
              },
            ],
          }),
        );
      }),
    );

    render(renderWithUser({ id: 1, email: "a@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("status")).toHaveTextContent("to_be_read"),
    );

    await userEvent.click(screen.getByRole("button", { name: "Finish OL1W" }));
    expect(screen.getByTestId("status")).toHaveTextContent("finished");
    expect(screen.getByTestId("busy")).toHaveTextContent("/works/OL1W");

    resolvePatch(jsonResponse({}, 500));
    await waitFor(() =>
      expect(screen.getByTestId("status")).toHaveTextContent("to_be_read"),
    );
    expect(screen.getByTestId("busy")).toHaveTextContent("idle");
    expect(screen.getByTestId("error")).toHaveTextContent(
      "Could not update this book's reading status.",
    );

    // rememberSavedBook updates entry and clears error
    await userEvent.click(
      screen.getByRole("button", { name: "Remember OL1W" }),
    );
    expect(screen.getByTestId("status")).toHaveTextContent("currently_reading");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("sends a logged-out save to login with the save pending", async () => {
    render(renderWithUser(null, ["/books/OL1W?tab=1"]));
    await userEvent.click(screen.getByRole("button", { name: "Save OL1W" }));
    const loginState = JSON.parse(
      screen.getByTestId("login-state").textContent ?? "{}",
    ) as {
      from?: {
        pathname: string;
        search: string;
        state?: { pendingSave?: string };
      };
    };
    expect(loginState.from?.pathname).toBe("/books/OL1W");
    expect(loginState.from?.search).toBe("?tab=1");
    expect(loginState.from?.state?.pendingSave).toBe("/works/OL1W");
  });

  it("keeps a save that finishes before the initial library load", async () => {
    let resolveLibrary!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Promise.resolve(
            jsonResponse(
              {
                id: 5,
                userId: 1,
                bookKey: "/works/OL1W",
                readingStatus: "to_be_read",
                createdAt: "2026-01-01",
              },
              201,
            ),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveLibrary = resolve;
        });
      }),
    );

    render(
      renderWithUser({ id: 1, email: "a@b.co" }, [
        { pathname: "/search", state: { pendingSave: "/works/OL1W" } },
      ]),
    );

    await waitFor(() =>
      expect(screen.getByTestId("keys")).toHaveTextContent("/works/OL1W"),
    );

    resolveLibrary(
      jsonResponse({
        books: [
          {
            id: 6,
            bookKey: "/works/OL2W",
            readingStatus: "finished",
            createdAt: "2026-01-02",
          },
        ],
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("keys")).toHaveTextContent("/works/OL2W"),
    );
    expect(screen.getByTestId("keys")).toHaveTextContent("/works/OL1W");
  });
});

const BOOK: SavedBook = {
  id: 12,
  bookKey: "/works/OL2W",
  readingStatus: "finished",
  createdAt: "2020-01-01",
};

function LibraryState() {
  const { saved, save, errors } = useSavedBooks();
  return (
    <>
      <button onClick={() => void save("/works/OL1W")}>Save old key</button>
      <button onClick={() => void save("/works/OL2W")}>Save current key</button>
      <output aria-label="Saved state">
        {JSON.stringify([...saved.values()])}
      </output>
      {errors["/works/OL1W"] && <p role="alert">{errors["/works/OL1W"]}</p>}
    </>
  );
}

function renderState() {
  renderWithProviders(<LibraryState />, {
    user: { id: 1, email: "reader@example.test" },
  });
}

function savedState() {
  return JSON.parse(
    screen.getByLabelText("Saved state").textContent!,
  ) as SavedBook[];
}

describe("saved-book identity state", () => {
  it("uses the server's canonical key and reading status after saving an old key", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? jsonResponse({ ...BOOK, userId: 1 }, 201)
        : jsonResponse({ books: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderState();
    await userEvent.click(screen.getByRole("button", { name: "Save old key" }));
    await waitFor(() => expect(savedState()).toEqual([BOOK]));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/library",
      expect.objectContaining({
        body: JSON.stringify({ bookKey: "/works/OL1W" }),
      }),
    );
  });

  it("replaces retired alias records when a duplicate-save response reloads the library", async () => {
    let loads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") return jsonResponse({}, 409);
        return jsonResponse({
          books:
            ++loads === 1
              ? [
                  { ...BOOK, bookKey: "/works/OL1W" },
                  { ...BOOK, id: 13, readingStatus: "to_be_read" },
                ]
              : [BOOK],
        });
      }),
    );
    renderState();
    await waitFor(() => expect(savedState()).toHaveLength(2));
    await userEvent.click(
      screen.getByRole("button", { name: "Save current key" }),
    );
    await waitFor(() => expect(savedState()).toEqual([BOOK]));
  });

  it("does not lose a completed save when an earlier library load finishes late", async () => {
    let finishLoad!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? Promise.resolve(jsonResponse({ ...BOOK, userId: 1 }, 201))
          : new Promise<Response>((resolve) => {
              finishLoad = resolve;
            }),
      ),
    );
    renderState();
    await userEvent.click(screen.getByRole("button", { name: "Save old key" }));
    await waitFor(() => expect(savedState()).toEqual([BOOK]));
    await act(async () => {
      finishLoad(jsonResponse({ books: [] }));
    });
    expect(savedState()).toEqual([BOOK]);
  });

  it("offers a friendly retry message when book resolution is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? jsonResponse({ error: "Internal server error" }, 502)
          : jsonResponse({ books: [] }),
      ),
    );
    renderState();
    await userEvent.click(screen.getByRole("button", { name: "Save old key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not save this book. Please try again.",
    );
    expect(savedState()).toEqual([]);
  });
});

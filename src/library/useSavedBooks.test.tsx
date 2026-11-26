import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { jsonResponse } from "../test/renderWithProviders";
import { useSavedBooks } from "./useSavedBooks";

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
  afterEach(() => vi.unstubAllGlobals());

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

  it("merges a save with a slow initial library load and redirects logged-out saves to login", async () => {
    // Logged-out save navigates to /login with pendingSave state
    const { unmount } = render(renderWithUser(null, ["/books/OL1W?tab=1"]));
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
    unmount();

    // Signed-in save completing before initial GET /api/library resolves is preserved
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
      expect(screen.getByTestId("keys")).toHaveTextContent(
        "/works/OL1W,/works/OL2W",
      ),
    );
  });
});

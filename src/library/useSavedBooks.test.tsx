import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { jsonResponse } from "../test/renderWithProviders";
import { useSavedBooks } from "./useSavedBooks";

function Probe() {
  const { saved } = useSavedBooks();
  return <p>{[...saved.keys()].join(",") || "none"}</p>;
}

function renderWithUser(user: AuthContextValue["user"]) {
  const auth: AuthContextValue = {
    user,
    loading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  };
  return (
    <MemoryRouter>
      <AuthContext value={auth}>
        <Probe />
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
      expect(screen.getByText("/works/OL1W")).toBeInTheDocument(),
    );

    rerender(renderWithUser(null));
    expect(screen.getByText("none")).toBeInTheDocument();

    activeUser = 2;
    rerender(renderWithUser({ id: 2, email: "b@b.co" }));
    await waitFor(() =>
      expect(screen.getByText("/works/OL2W")).toBeInTheDocument(),
    );
    expect(screen.queryByText(/OL1W/)).not.toBeInTheDocument();
  });
});

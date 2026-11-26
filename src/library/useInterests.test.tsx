import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BookGenre } from "../../shared/books";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { jsonResponse } from "../test/renderWithProviders";
import { useInterests } from "./useInterests";

function Probe() {
  const { genres, savedGenres, error, toggle } = useInterests();
  return (
    <div>
      <p data-testid="genres">{genres ? genres.join(",") : "null"}</p>
      <p data-testid="saved">{savedGenres ? savedGenres.join(",") : "null"}</p>
      <p data-testid="error">{error}</p>
      {(["Fantasy", "Mystery", "Horror"] as BookGenre[]).map((genre) => (
        <button key={genre} type="button" onClick={() => toggle(genre)}>
          {genre}
        </button>
      ))}
    </div>
  );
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
    <AuthContext value={auth}>
      <Probe />
    </AuthContext>
  );
}

describe("useInterests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not fetch when logged out and surfaces load errors when signed in", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 500));
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(renderWithUser(null));
    expect(screen.getByTestId("genres")).toHaveTextContent("null");
    expect(fetchMock).not.toHaveBeenCalled();

    rerender(renderWithUser({ id: 1, email: "a@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("error")).toHaveTextContent(
        "Could not load your genres.",
      ),
    );
    expect(screen.getByTestId("genres")).toHaveTextContent("null");
  });

  it("toggles genres in canonical order, queues saves while in flight, and rolls back on failure", async () => {
    const putResolvers: ((res: Response) => void)[] = [];
    const putBodies: BookGenre[][] = [];
    const fetchMock = vi.fn((_input: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const parsed = JSON.parse(init.body as string) as {
          genres: BookGenre[];
        };
        putBodies.push(parsed.genres);
        return new Promise<Response>((resolve) => {
          putResolvers.push(resolve);
        });
      }
      return Promise.resolve(jsonResponse({ genres: ["Mystery"] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(renderWithUser({ id: 1, email: "a@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("genres")).toHaveTextContent("Mystery"),
    );

    // Click Fantasy (starts PUT #1), then Horror while PUT #1 is still in flight (queued)
    await userEvent.click(screen.getByRole("button", { name: "Fantasy" }));
    await userEvent.click(screen.getByRole("button", { name: "Horror" }));

    expect(screen.getByTestId("genres")).toHaveTextContent(
      "Fantasy,Mystery,Horror",
    );
    expect(screen.getByTestId("saved")).toHaveTextContent("Mystery");
    expect(putBodies).toEqual([["Fantasy", "Mystery"]]);

    // Finish PUT #1 -> automatically dispatches queued PUT #2
    putResolvers[0]?.(jsonResponse({ genres: ["Fantasy", "Mystery"] }));
    await waitFor(() => expect(putBodies).toHaveLength(2));
    expect(putBodies[1]).toEqual(["Fantasy", "Mystery", "Horror"]);

    putResolvers[1]?.(
      jsonResponse({ genres: ["Fantasy", "Mystery", "Horror"] }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("saved")).toHaveTextContent(
        "Fantasy,Mystery,Horror",
      ),
    );

    // Toggle Mystery off, then fail the PUT -> reverts to last confirmed list
    await userEvent.click(screen.getByRole("button", { name: "Mystery" }));
    expect(screen.getByTestId("genres")).toHaveTextContent("Fantasy,Horror");
    putResolvers[2]?.(jsonResponse({}, 500));

    await waitFor(() =>
      expect(screen.getByTestId("error")).toHaveTextContent(
        "Could not save your genres.",
      ),
    );
    expect(screen.getByTestId("genres")).toHaveTextContent(
      "Fantasy,Mystery,Horror",
    );
  });

  it("ignores stale responses after switching users or logging out", async () => {
    let resolveUser1Put!: (res: Response) => void;
    let activeUser = 1;
    const fetchMock = vi.fn((_input: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return new Promise<Response>((resolve) => {
          resolveUser1Put = resolve;
        });
      }
      return Promise.resolve(
        jsonResponse({ genres: activeUser === 1 ? ["Fantasy"] : ["Horror"] }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(renderWithUser({ id: 1, email: "a@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("genres")).toHaveTextContent("Fantasy"),
    );

    await userEvent.click(screen.getByRole("button", { name: "Mystery" }));

    activeUser = 2;
    rerender(renderWithUser({ id: 2, email: "b@b.co" }));
    await waitFor(() =>
      expect(screen.getByTestId("genres")).toHaveTextContent("Horror"),
    );

    // Stale save from user 1 resolves after switch
    resolveUser1Put(jsonResponse({ genres: ["Fantasy", "Mystery"] }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId("genres")).toHaveTextContent("Horror");

    rerender(renderWithUser(null));
    expect(screen.getByTestId("genres")).toHaveTextContent("null");
  });
});

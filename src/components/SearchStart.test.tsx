import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SavedBook } from "../../shared/library";
import { AuthContext, type AuthContextValue } from "../auth/useAuth";
import { jsonResponse } from "../test/renderWithProviders";
import SearchStart from "./SearchStart";

function renderStart(
  props: Partial<Parameters<typeof SearchStart>[0]> = {},
  user: AuthContextValue["user"] = null,
) {
  const auth: AuthContextValue = {
    user,
    loading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  };
  return (
    <AuthContext value={auth}>
      <SearchStart
        reading={props.reading ?? []}
        recentSearches={props.recentSearches ?? []}
        onSearch={props.onSearch ?? vi.fn()}
        onOpenBook={props.onOpenBook ?? vi.fn()}
      />
    </AuthContext>
  );
}

function savedBook(n: number): SavedBook {
  return {
    id: n,
    bookKey: `/works/OL${n}W`,
    readingStatus: "currently_reading",
    createdAt: "2026-01-01",
  };
}

describe("SearchStart", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("caps currently reading shelf at 6 books, requests includeAuthors=false, and skips failed details", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        requestedUrls.push(input);
        if (input.includes("OL2W")) {
          return jsonResponse({ error: "Not found" }, 404);
        }
        const match = /OL(\d+)W/.exec(input);
        const id = match?.[1] ?? "0";
        return jsonResponse({
          key: `/works/OL${id}W`,
          title: `Book ${id}`,
          authors: [],
        });
      }),
    );

    const onOpenBook = vi.fn();
    const reading = Array.from({ length: 8 }, (_, i) => savedBook(i + 1));
    render(renderStart({ reading, onOpenBook }));

    expect(
      await screen.findByRole("button", { name: "Book 1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book 6" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Book 2" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Book 7" }),
    ).not.toBeInTheDocument();

    expect(requestedUrls).toHaveLength(6);
    for (const url of requestedUrls) {
      expect(url).toContain("includeAuthors=false");
    }

    await userEvent.click(screen.getByRole("button", { name: "Book 1" }));
    expect(onOpenBook).toHaveBeenCalledWith("/works/OL1W");
  });

  it("shows interests load error without genre chips", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ error: "down" }, 500)),
    );

    render(renderStart({}, { id: 1, email: "a@b.co" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your genres.",
    );
    expect(
      screen.queryByRole("button", { name: "Fantasy" }),
    ).not.toBeInTheDocument();
  });

  it("retries failed recommendations on Try again and clears stale recommendations across users", async () => {
    let recCalls = 0;
    let activeUser = 1;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === "/api/interests") {
          return jsonResponse({
            genres: activeUser === 1 ? ["Fantasy"] : ["Mystery"],
          });
        }
        if (input === "/api/recommendations") {
          recCalls += 1;
          if (recCalls === 1) {
            return jsonResponse({ error: "Upstream error" }, 502);
          }
          if (activeUser === 1) {
            return jsonResponse({
              books: [
                {
                  key: "/works/OL10W",
                  title: "User 1 Pick",
                  author_name: ["Author One"],
                },
              ],
            });
          }
          return new Promise<Response>(() => {});
        }
        return jsonResponse({});
      }),
    );

    const onOpenBook = vi.fn();
    const { rerender } = render(
      renderStart({ onOpenBook }, { id: 1, email: "a@b.co" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load recommendations.",
    );

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    const pick = await screen.findByRole("button", { name: /User 1 Pick/ });
    await userEvent.click(pick);
    expect(onOpenBook).toHaveBeenCalledWith("/works/OL10W", {
      key: "/works/OL10W",
      title: "User 1 Pick",
      author_name: ["Author One"],
    });

    // Switch to user 2 while user 2's recommendations are still loading
    activeUser = 2;
    rerender(renderStart({ onOpenBook }, { id: 2, email: "b@b.co" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /User 1 Pick/ }),
      ).not.toBeInTheDocument(),
    );
  });
});

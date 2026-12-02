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
    sessionExpired: false,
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

  const USER_1_PICK = {
    key: "/works/OL10W",
    title: "User 1 Pick",
    author_name: ["Author One"],
  };

  // user 1 likes Fantasy, user 2 likes Mystery; `recommendations` answers
  // each recommendations request in turn
  function stubStartApi(
    activeUser: () => number,
    recommendations: () => Response | Promise<Response>,
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === "/api/interests") {
          return jsonResponse({
            genres: activeUser() === 1 ? ["Fantasy"] : ["Mystery"],
          });
        }
        if (input === "/api/recommendations") return recommendations();
        return jsonResponse({});
      }),
    );
  }

  it("retries failed recommendations on Try again", async () => {
    let recCalls = 0;
    stubStartApi(
      () => 1,
      () =>
        ++recCalls === 1
          ? jsonResponse({ error: "Upstream error" }, 502)
          : jsonResponse({ books: [USER_1_PICK] }),
    );
    const onOpenBook = vi.fn();
    render(renderStart({ onOpenBook }, { id: 1, email: "a@b.co" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load recommendations.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await userEvent.click(
      await screen.findByRole("button", { name: /User 1 Pick/ }),
    );
    expect(onOpenBook).toHaveBeenCalledWith("/works/OL10W", USER_1_PICK);
  });

  it("clears one user's recommendations while the next user's load", async () => {
    let activeUser = 1;
    stubStartApi(
      () => activeUser,
      () =>
        activeUser === 1
          ? jsonResponse({ books: [USER_1_PICK] })
          : new Promise<Response>(() => {}),
    );
    const onOpenBook = vi.fn();
    const { rerender } = render(
      renderStart({ onOpenBook }, { id: 1, email: "a@b.co" }),
    );
    await screen.findByRole("button", { name: /User 1 Pick/ });

    activeUser = 2;
    rerender(renderStart({ onOpenBook }, { id: 2, email: "b@b.co" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /User 1 Pick/ }),
      ).not.toBeInTheDocument(),
    );
  });
});

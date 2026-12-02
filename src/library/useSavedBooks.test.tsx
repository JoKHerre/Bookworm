import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SavedBook } from "../../shared/library";
import { jsonResponse, renderWithProviders } from "../test/renderWithProviders";
import { useSavedBooks } from "./useSavedBooks";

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

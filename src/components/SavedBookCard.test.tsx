import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import SavedBookCard, { type SavedBookCardData } from "./SavedBookCard";

const BOOK: SavedBookCardData = {
  id: 12,
  bookKey: "/works/OL1W",
  readingStatus: "currently_reading",
  details: {
    key: "/works/OL1W",
    title: "Dune",
    authors: ["Frank Herbert"],
    covers: [42],
    tags: [],
  },
};
function props() {
  return {
    book: BOOK,
    removeFrom: "collection" as const,
    onViewBook: vi.fn(),
    onReadingStatusChange: vi.fn(),
    onRemove: vi.fn(),
  };
}

describe("SavedBookCard", () => {
  it("shows metadata and connects details, status, and membership actions", async () => {
    const callbacks = props();
    render(
      <ul>
        <SavedBookCard {...callbacks} rating={4} />
      </ul>,
    );
    expect(screen.getByRole("img", { name: "Cover of Dune" })).toHaveAttribute(
      "src",
      "https://covers.openlibrary.org/b/id/42-M.jpg",
    );
    expect(screen.getByText("Frank Herbert")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Rated 4 out of 5 stars" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "View details for Dune" }),
    );
    expect(callbacks.onViewBook).toHaveBeenCalledOnce();
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Reading status for Dune" }),
      "finished",
    );
    expect(callbacks.onReadingStatusChange).toHaveBeenCalledWith("finished");
    await userEvent.click(
      screen.getByRole("button", { name: "Remove Dune from collection" }),
    );
    expect(callbacks.onRemove).toHaveBeenCalledOnce();
  });
  it("distinguishes removal from My Library", () => {
    render(
      <ul>
        <SavedBookCard {...props()} removeFrom="library" />
      </ul>,
    );
    expect(
      screen.getByRole("button", { name: "Remove Dune from my library" }),
    ).toHaveTextContent("Remove");
    expect(
      screen.queryByText("Remove from collection"),
    ).not.toBeInTheDocument();
  });
  it("keeps the fallback and removal available without exposing an internal book key", () => {
    render(
      <ul>
        <SavedBookCard {...props()} book={{ ...BOOK, details: null }} />
      </ul>,
    );
    expect(screen.queryByText("/works/OL1W")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "View details for Book details unavailable",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Author unavailable")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Remove Book details unavailable from collection",
      }),
    ).toBeEnabled();
  });
  it.each(["remove", "status"])(
    "prevents conflicting actions during %s and displays errors",
    (action) => {
      render(
        <ul>
          <SavedBookCard
            {...props()}
            isRemoving={action === "remove"}
            isUpdatingReadingStatus={action === "status"}
            readingStatusError="Status failed"
            removalError="Removal failed"
          />
        </ul>,
      );
      expect(screen.getByRole("combobox")).toBeDisabled();
      expect(
        screen.getByRole("button", {
          name: `${action === "remove" ? "Removing" : "Remove"} Dune from collection`,
        }),
      ).toBeDisabled();
      expect(screen.getAllByRole("alert")).toHaveLength(2);
      expect(screen.getByRole("combobox")).toHaveAccessibleDescription(
        "Status failed",
      );
    },
  );
});

describe("COL-08-T-3 note shortcuts", () => {
  it.each([1, 3])(
    "displays positive note shortcuts on library cards (%i)",
    async (noteCount) => {
      const callbacks = props();
      const onViewNotes = vi.fn();
      render(
        <ul>
          <SavedBookCard
            {...callbacks}
            removeFrom="library"
            noteCount={noteCount}
            onViewNotes={onViewNotes}
          />
        </ul>,
      );
      const button = screen.getByRole("button", {
        name: `View ${noteCount} ${noteCount === 1 ? "note" : "notes"} for Dune`,
      });
      expect(button).toHaveTextContent(
        `${noteCount} ${noteCount === 1 ? "note" : "notes"}`,
      );
      await userEvent.click(button);
      expect(onViewNotes).toHaveBeenCalledOnce();
      expect(callbacks.onViewBook).not.toHaveBeenCalled();
      await userEvent.click(
        screen.getByRole("button", { name: "View details for Dune" }),
      );
      expect(callbacks.onViewBook).toHaveBeenCalledOnce();
    },
  );
  it("hides zero and unknown counts and preserves collection cards", () => {
    const { rerender } = render(
      <ul>
        <SavedBookCard {...props()} noteCount={0} onViewNotes={vi.fn()} />
      </ul>,
    );
    expect(
      screen.queryByRole("button", { name: /View .* notes? for/ }),
    ).not.toBeInTheDocument();
    rerender(
      <ul>
        <SavedBookCard {...props()} />
      </ul>,
    );
    expect(
      screen.queryByRole("button", { name: /View .* notes? for/ }),
    ).not.toBeInTheDocument();
  });
});

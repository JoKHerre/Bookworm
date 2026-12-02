import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { libraryCatalogRecordUrl } from "../../shared/availability";
import { jsonResponse } from "../test/renderWithProviders";
import SimilarAtLibrarySection from "./SimilarAtLibrarySection";

describe("SimilarAtLibrarySection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows loading state and renders library catalog links with formatted metadata", async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SimilarAtLibrarySection
        title="Dune"
        format="book"
        heading="Physical copies at library"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Physical copies at library" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Searching library...",
    );

    resolveFetch(
      jsonResponse({
        results: [
          {
            bibid: "12345",
            title: "Dune",
            author: "Herbert, Frank,",
            format: "Book",
          },
          {
            bibid: "67890",
            title: "Dune Messiah",
          },
        ],
      }),
    );

    const firstLink = await screen.findByRole("link", { name: "Dune" });
    expect(firstLink).toHaveAttribute("href", libraryCatalogRecordUrl("12345"));
    expect(screen.getByText("Herbert, Frank · Book")).toBeInTheDocument();

    const secondLink = screen.getByRole("link", { name: "Dune Messiah" });
    expect(secondLink).toHaveAttribute(
      "href",
      libraryCatalogRecordUrl("67890"),
    );
    expect(document.querySelectorAll(".library-record-meta")).toHaveLength(1);
  });

  it("shows empty message when no titles are returned", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ results: [] })),
    );

    render(
      <SimilarAtLibrarySection
        title="Unknown"
        format="ebook"
        heading="Ebooks at library"
      />,
    );

    expect(await screen.findByText("No titles found.")).toBeInTheDocument();
  });

  it("shows an error alert and retries when clicking Retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: "Catalog unavailable" }, 502),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          results: [{ bibid: "111", title: "Dune", format: "Book" }],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SimilarAtLibrarySection
        title="Dune"
        format="book"
        heading="Books at library"
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Catalog unavailable",
    );

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("link", { name: "Dune" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts in-flight requests on prop change and unmount", async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn((_input: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender, unmount } = render(
      <SimilarAtLibrarySection title="Dune" format="book" heading="Books" />,
    );
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    rerender(
      <SimilarAtLibrarySection title="Dune" format="ebook" heading="Ebooks" />,
    );
    await waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });
});

import { describe, expect, it, vi } from "vitest";
import { getRecommendations } from "./recommendations";
import { jsonResponse } from "../test/renderWithProviders";

describe("api/recommendations", () => {
  it("loads valid recommendations with signal and preserves AbortError", async () => {
    const books = [
      { key: "/works/OL1W", title: "Dune", author_name: ["Frank Herbert"] },
    ];
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ books }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getRecommendations(controller.signal)).resolves.toEqual(books);
    expect(fetchMock).toHaveBeenCalledWith("/api/recommendations", {
      signal: controller.signal,
    });

    const abort = new DOMException("Aborted", "AbortError");
    controller.abort(abort);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));
    await expect(getRecommendations(controller.signal)).rejects.toBe(abort);
  });

  it("DIS-01-T-3 rejects a malformed recommendations response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ books: [{ key: "OL1W" }] })),
    );
    await expect(getRecommendations()).rejects.toThrow(
      "Could not load recommendations.",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ error: "down" }, 502)),
    );
    await expect(getRecommendations()).rejects.toThrow(
      "Could not load recommendations.",
    );

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(getRecommendations()).rejects.toThrow("Unable to connect.");
  });
});

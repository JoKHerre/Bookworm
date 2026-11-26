import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../test/renderWithProviders";
import { getInterests, saveInterests } from "./interests";

describe("api/interests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("getInterests loads and validates genres", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ genres: ["Fantasy", "Sci-fi"] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getInterests(controller.signal)).resolves.toEqual([
      "Fantasy",
      "Sci-fi",
    ]);
    expect(fetchMock).toHaveBeenCalledWith("/api/interests", {
      signal: controller.signal,
    });
  });

  it("getInterests maps HTTP, network, and schema errors and preserves aborts", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 500)));
    await expect(getInterests()).rejects.toThrow("Could not load your genres.");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(getInterests()).rejects.toThrow("Unable to connect.");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ genres: ["NotAGenre"] })),
    );
    await expect(getInterests()).rejects.toThrow("Could not load your genres.");

    const controller = new AbortController();
    const abort = new DOMException("Aborted", "AbortError");
    controller.abort(abort);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));
    await expect(getInterests(controller.signal)).rejects.toBe(abort);
  });

  it("saveInterests sends PUT /api/interests and maps failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ genres: ["Mystery"] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(saveInterests(["Mystery"])).resolves.toEqual(["Mystery"]);
    expect(fetchMock).toHaveBeenCalledWith("/api/interests", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ genres: ["Mystery"] }),
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 500)));
    await expect(saveInterests(["Mystery"])).rejects.toThrow(
      "Could not save your genres.",
    );

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(saveInterests(["Mystery"])).rejects.toThrow(
      "Unable to connect.",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ genres: "bad" })),
    );
    await expect(saveInterests(["Mystery"])).rejects.toThrow(
      "Could not save your genres.",
    );
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  getLibrary,
  importBooks,
  removeSavedBook,
  saveBook,
  updateReadingStatus,
} from "./library";
import { jsonResponse } from "../test/renderWithProviders";

describe("api/library", () => {
  it("getLibrary, saveBook, and removeSavedBook call the expected endpoints", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ books: [] }))
      .mockResolvedValueOnce(
        jsonResponse(
          { id: 7, userId: 1, bookKey: "/works/OL1W", createdAt: "2026-01-01" },
          201,
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getLibrary(controller.signal)).resolves.toEqual({ books: [] });
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/library", {
      signal: controller.signal,
    });

    await expect(saveBook("/works/OL1W")).resolves.toMatchObject({ id: 7 });
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookKey: "/works/OL1W" }),
    });

    await expect(removeSavedBook(7)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/library/7", {
      method: "DELETE",
    });
  });

  it("updates reading status and validates the returned saved-book identity", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: 12, readingStatus: "finished" }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await updateReadingStatus(12, "finished")).toEqual({
      id: 12,
      readingStatus: "finished",
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/library/12/reading-status",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ readingStatus: "finished" }),
      },
    );
  });
  it.each([
    {},
    { id: 13, readingStatus: "finished" },
    { id: 12, readingStatus: "invalid" },
  ])("rejects an invalid reading-status response", async (body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));
    await expect(updateReadingStatus(12, "finished")).rejects.toThrow(
      "Could not update",
    );
  });
  it.each([401, 404, 500])(
    "maps reading-status HTTP %s errors",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(jsonResponse({}, status)),
      );
      await expect(updateReadingStatus(12, "finished")).rejects.toMatchObject({
        status,
      });
    },
  );
  it("maps a reading-status network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(updateReadingStatus(12, "finished")).rejects.toMatchObject({
      status: 0,
    });
  });

  it("IMP-01-T-5 importBooks posts the keys", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ added: ["/works/OL1W"], alreadySaved: ["/works/OL2W"] }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(importBooks(["/works/OL1W", "/works/OL2W"])).resolves.toEqual({
      added: ["/works/OL1W"],
      alreadySaved: ["/works/OL2W"],
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/library/import");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      bookKeys: ["/works/OL1W", "/works/OL2W"],
    });
  });

  it("IMP-01-T-5 importBooks maps failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ error: "Internal server error" }, 502),
        ),
    );
    await expect(importBooks(["/works/OL1W"])).rejects.toThrow(
      "Could not import these books. Please try again.",
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 401)));
    await expect(importBooks(["/works/OL1W"])).rejects.toThrow(
      "Your session has expired. Please log in again.",
    );

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 500)));
    await expect(importBooks(["/works/OL1W"])).rejects.toThrow(
      "Could not import these books.",
    );

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("down")));
    await expect(importBooks(["/works/OL1W"])).rejects.toThrow(
      "Could not import these books.",
    );
  });

  it("IMP-03-T-3 importBooks rejects a response without key lists", async () => {
    for (const body of [
      { added: 1, alreadySaved: 0 },
      { added: ["/works/OL1W"] },
      { added: [1], alreadySaved: [] },
    ]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));
      await expect(importBooks(["/works/OL1W"])).rejects.toThrow(
        "Could not import these books.",
      );
    }
  });
});

it("COL-08-T-3 keeps note counts in the library response", async () => {
  const { getLibrary } = await import("./library");
  const books = [
    {
      id: 1,
      bookKey: "/works/OL1W",
      readingStatus: "finished",
      createdAt: "2026-01-01",
      noteCount: 3,
    },
  ];
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ books }));
  vi.stubGlobal("fetch", fetchMock);
  const signal = new AbortController().signal;
  await expect(getLibrary(signal)).resolves.toEqual({ books });
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/library", { signal });
});

import { afterEach, expect, it, vi } from "vitest";
import { getNotes } from "./notes";
import { onUnauthorized } from "./client";
import { jsonResponse } from "../test/renderWithProviders";

afterEach(() => onUnauthorized(null));

it("COL-08-T-4 fetches notes for an encoded work key", async () => {
  const notes = [{ id: 3 }, { id: 1 }];
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ notes }));
  vi.stubGlobal("fetch", fetchMock);
  const controller = new AbortController();
  await expect(getNotes("/works/OL123W", controller.signal)).resolves.toEqual(
    notes,
  );
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    "/api/notes?bookKey=%2Fworks%2FOL123W",
    { signal: controller.signal },
  );
});

it("COL-08-T-4 handles notes request failures and cancellation", async () => {
  const unauthorized = vi.fn();
  onUnauthorized(unauthorized);
  for (const status of [400, 401, 500]) {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ error: "Internal detail" }, status)),
    );
    await expect(getNotes("/works/OL1W")).rejects.toThrow(
      "Could not load your notes.",
    );
  }
  expect(unauthorized).toHaveBeenCalledTimes(1);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  await expect(getNotes("/works/OL1W")).rejects.toThrow(
    "Could not load your notes.",
  );
  const controller = new AbortController();
  controller.abort();
  const aborted = new DOMException("Cancelled", "AbortError");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(aborted));
  await expect(getNotes("/works/OL1W", controller.signal)).rejects.toBe(
    aborted,
  );
});

it("COL-08-T-3 sends note mutation requests and maps errors", async () => {
  const { createNote, updateNote, deleteNote } = await import("./notes");
  const saved = { id: 42, content: "Thought", reference: null };
  const signal = new AbortController().signal;
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(jsonResponse(saved))
    .mockResolvedValueOnce(jsonResponse(saved))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  await expect(
    createNote("/works/OL1W", "Thought", null, signal),
  ).resolves.toEqual(saved);
  await expect(updateNote(42, { reference: null }, signal)).resolves.toEqual(
    saved,
  );
  await expect(deleteNote(42, signal)).resolves.toBeUndefined();
  expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      bookKey: "/works/OL1W",
      content: "Thought",
      reference: null,
    }),
  });
  expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/notes/42", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ reference: null }),
  });
  expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/notes/42", {
    method: "DELETE",
    signal,
  });
  const unauthorized = vi.fn();
  onUnauthorized(unauthorized);
  for (const status of [400, 401, 404, 500, 0]) {
    vi.stubGlobal(
      "fetch",
      status
        ? vi
            .fn()
            .mockImplementation(async () =>
              jsonResponse({ error: "Server internals" }, status),
            )
        : vi.fn().mockRejectedValue(new TypeError("offline")),
    );
    await expect(createNote("/works/OL1W", "Thought", null)).rejects.toThrow(
      status === 400
        ? "Check your note and reference, then try again."
        : "Could not save your note. Please try again.",
    );
    await expect(updateNote(42, { content: "Edit" })).rejects.toThrow(
      status === 400
        ? "Check your note and reference, then try again."
        : status === 404
          ? "This note could not be found. Reload the page to refresh your notes."
          : "Could not save your note. Please try again.",
    );
    await expect(deleteNote(42)).rejects.toThrow(
      status === 404
        ? "This note could not be found. Reload the page to refresh your notes."
        : "Could not delete your note. Please try again.",
    );
  }
  expect(unauthorized).toHaveBeenCalledTimes(3);
});

it("getNotes rejects malformed non-array responses", async () => {
  for (const body of [null, {}, { notes: "not-an-array" }]) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));
    await expect(getNotes("/works/OL1W")).rejects.toThrow(
      "Could not load your notes.",
    );
  }
});

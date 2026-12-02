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

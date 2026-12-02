import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../test/renderWithProviders";
import { getCurrentUser, login, logout, register } from "./auth";

describe("api/auth", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("getCurrentUser returns the user on 200 and null on API/network failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ id: 1, email: "a@b.co" })),
    );
    await expect(getCurrentUser()).resolves.toEqual({ id: 1, email: "a@b.co" });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 401)));
    await expect(getCurrentUser()).resolves.toBeNull();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("login sends the credentials and returns the user", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: 2, email: "a@b.co" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      login({ email: "a@b.co", password: "password123" }),
    ).resolves.toEqual({ id: 2, email: "a@b.co" });
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", password: "password123" }),
    });
  });

  it("login shows the server's message for rejected credentials", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ error: "Incorrect email or password" }, 401),
        ),
    );
    await expect(login({ email: "a@b.co", password: "wrong" })).rejects.toThrow(
      "Incorrect email or password",
    );
  });

  it("login and register name the action when the server gives no message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 500)));
    await expect(
      login({ email: "a@b.co", password: "password123" }),
    ).rejects.toThrow("Could not log in.");
    await expect(
      register({ email: "a@b.co", password: "password123" }),
    ).rejects.toThrow("Could not sign up.");
  });

  it("register reports a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(
      register({ email: "a@b.co", password: "password123" }),
    ).rejects.toThrow("Unable to connect.");
  });

  it("logout swallows HTTP errors once the server replies but rethrows network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 500)));
    await expect(logout()).resolves.toBeUndefined();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(logout()).rejects.toMatchObject({ status: 0 });
  });
});

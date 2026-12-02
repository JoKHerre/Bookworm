import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../test/renderWithProviders";
import Header from "./Header";

describe("Header", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("remembers the home branch in this browser", async () => {
    const first = renderWithProviders(<Header />);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Home branch" }),
      "Capitola",
    );
    first.unmount();

    renderWithProviders(<Header />);
    expect(screen.getByRole("combobox", { name: "Home branch" })).toHaveValue(
      "Capitola",
    );
  });

  it("keeps working when the browser blocks storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    renderWithProviders(<Header />);
    const select = screen.getByRole("combobox", { name: "Home branch" });

    expect(select).toHaveValue("");
    await userEvent.selectOptions(select, "Felton");
    expect(select).toHaveValue("Felton");
  });

  it("ignores unrecognized home branch values in storage", () => {
    localStorage.setItem("homeBranch", "Old Closed Branch");
    renderWithProviders(<Header />);
    expect(screen.getByRole("combobox", { name: "Home branch" })).toHaveValue(
      "",
    );
  });

  it("updates the home branch when storage changes in another tab", () => {
    renderWithProviders(<Header />);
    const select = screen.getByRole("combobox", { name: "Home branch" });
    expect(select).toHaveValue("");

    localStorage.setItem("homeBranch", "Downtown");
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "homeBranch",
          newValue: "Downtown",
        }),
      );
    });
    expect(select).toHaveValue("Downtown");
  });

  it("TST-01-T-1 header when signed out", () => {
    renderWithProviders(<Header />);
    expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Log out" }),
    ).not.toBeInTheDocument();
  });

  it("TST-01-T-1 header when signed in", async () => {
    const { auth } = renderWithProviders(<Header />, {
      user: { id: 1, email: "a@b.co" },
    });
    expect(
      screen.queryByRole("link", { name: "Log in" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it("header marks My Library on its own page and on import", () => {
    const first = renderWithProviders(<Header />, {
      route: "/personal-library",
    });
    expect(screen.getByRole("link", { name: "My Library" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    first.unmount();

    renderWithProviders(<Header />, { route: "/import" });
    expect(screen.getByRole("link", { name: "My Library" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("link", { name: "Discover" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("REF-01-T-3 header links only to pages that exist", () => {
    renderWithProviders(<Header />);
    const links = screen
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]);
    expect(links).toEqual([
      ["Bookworm", "/"],
      ["Discover", "/search"],
      ["My Library", "/personal-library"],
      ["Log in", "/login"],
    ]);
  });

  it("does not mark the Bookworm logo as the current page", () => {
    renderWithProviders(<Header />, { route: "/" });
    expect(screen.getByRole("link", { name: "Bookworm" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("marks My Library on collection pages", () => {
    renderWithProviders(<Header />, {
      route: "/personal-library/collections/7",
    });
    expect(screen.getByRole("link", { name: "My Library" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("shows an error alert when logout fails", async () => {
    const { auth } = renderWithProviders(<Header />, {
      user: { id: 1, email: "a@b.co" },
    });
    vi.mocked(auth.logout).mockRejectedValueOnce(new Error("Offline"));
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not log out. Please try again.",
    );
  });

  it("disables Log out while logging out", async () => {
    const { auth } = renderWithProviders(<Header />, {
      user: { id: 1, email: "a@b.co" },
    });
    let finishLogout!: () => void;
    vi.mocked(auth.logout).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishLogout = resolve;
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));

    const button = screen.getByRole("button", { name: "Logging out…" });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(auth.logout).toHaveBeenCalledOnce();

    await act(async () => finishLogout());
    expect(screen.getByRole("button", { name: "Log out" })).toBeEnabled();
  });
});

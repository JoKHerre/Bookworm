import { render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { AuthContext, type AuthContextValue } from "./auth/useAuth";
import { renderWithProviders } from "./test/renderWithProviders";

let shouldThrowInSearch = false;

function MockSearchPage() {
  if (shouldThrowInSearch) {
    throw new Error("boom");
  }
  const location = useLocation();
  return (
    <div>
      <h1>Search</h1>
      <p data-testid="search-location">
        {location.pathname}
        {location.search}
      </p>
      <p data-testid="search-state">{JSON.stringify(location.state)}</p>
    </div>
  );
}

// the guarded pages fetch on mount; the route tests only care where they land
vi.mock("./pages/PersonalLibraryPage", () => ({
  default: () => <h1>My Library</h1>,
}));
vi.mock("./pages/SearchPage", () => ({
  default: () => <MockSearchPage />,
}));
vi.mock("./pages/CollectionDetailsPage", () => ({
  default: () => <h1>Collection details</h1>,
}));

describe("App routes", () => {
  it("COL-05-T-4 protects collection detail routes", () => {
    renderWithProviders(<App />, { route: "/personal-library/collections/7" });
    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Collection details" }),
    ).not.toBeInTheDocument();
  });
  it("COL-05-T-4 allows signed-in users to open a direct collection URL", () => {
    renderWithProviders(<App />, {
      route: "/personal-library/collections/7",
      user: { id: 1, email: "reader@example.test" },
    });
    expect(
      screen.getByRole("heading", { name: "Collection details" }),
    ).toBeInTheDocument();
  });
  it("TST-01-T-1 signed-out library redirects", () => {
    renderWithProviders(<App />, { route: "/personal-library" });
    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "My Library" }),
    ).not.toBeInTheDocument();
  });

  it("TST-01-T-1 signed-in login redirects", () => {
    renderWithProviders(<App />, {
      route: "/login",
      user: { id: 1, email: "a@b.co" },
    });
    expect(
      screen.queryByRole("heading", { name: "Log in" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
  });

  it("TST-01-T-1 signed-in user reaches the library", () => {
    renderWithProviders(<App />, {
      route: "/personal-library",
      user: { id: 1, email: "a@b.co" },
    });
    expect(
      screen.getByRole("heading", { name: "My Library" }),
    ).toBeInTheDocument();
  });

  it("IMP-01-T-2 signed-out import page redirects", () => {
    renderWithProviders(<App />, { route: "/import" });
    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });

  it("IMP-01-T-2 signed-in user reaches the import page", () => {
    renderWithProviders(<App />, {
      route: "/import",
      user: { id: 1, email: "a@b.co" },
    });
    expect(
      screen.getByRole("heading", { name: "Import books" }),
    ).toBeInTheDocument();
  });

  afterEach(() => {
    shouldThrowInSearch = false;
    vi.restoreAllMocks();
  });

  it("redirects root and unknown routes to /search", () => {
    const first = renderWithProviders(<App />, { route: "/" });
    expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
    first.unmount();

    renderWithProviders(<App />, { route: "/does-not-exist" });
    expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
  });

  it("shows a loading status while auth is initializing", () => {
    const auth: AuthContextValue = {
      user: null,
      loading: true,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
    };
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <AuthContext value={auth}>
          <App />
        </AuthContext>
      </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
  });

  it("RedirectIfAuthed restores the original destination, query string, and state", () => {
    const auth: AuthContextValue = {
      user: { id: 1, email: "a@b.co" },
      loading: false,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
    };
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/login",
            state: {
              from: {
                pathname: "/search",
                search: "?q=dune",
                state: { pendingSave: "/works/OL1W" },
              },
            },
          },
        ]}
      >
        <AuthContext value={auth}>
          <App />
        </AuthContext>
      </MemoryRouter>,
    );

    expect(screen.getByTestId("search-location")).toHaveTextContent(
      "/search?q=dune",
    );
    expect(screen.getByTestId("search-state")).toHaveTextContent(
      JSON.stringify({ pendingSave: "/works/OL1W" }),
    );
  });

  it("AppErrorBoundary catches unhandled render errors and shows a reload button", () => {
    shouldThrowInSearch = true;
    vi.spyOn(console, "error").mockImplementation(() => {});

    renderWithProviders(<App />, { route: "/search" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to display this page",
    );
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("RequireAuth explains an expired session on the login page", () => {
    renderWithProviders(<App />, {
      route: "/personal-library",
      user: null,
      sessionExpired: true,
    });
    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your session has expired. Please log in again.",
    );
  });
});

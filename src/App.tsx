import { Component, type ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { useAuth } from "./auth/useAuth";
import { AuthForm } from "./components/AuthForm";
import SearchPage from "./pages/SearchPage";
import Header from "./components/Header";
import PersonalLibraryPage from "./pages/PersonalLibraryPage";
import BookDetailsPage from "./pages/BookDetailsPage";
import ImportBooksPage from "./pages/ImportBooksPage";
import CollectionDetailsPage from "./pages/CollectionDetailsPage";
import type { AuthLocationState } from "./routes";

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Unhandled render error:", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="app-error" role="alert">
          <h1>Unable to display this page</h1>
          <p>Reload the page to try again.</p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

function MainLayout() {
  return (
    <div className="app-shell">
      <Header />
      <Outlet />
    </div>
  );
}

function RequireAuth() {
  const { user, sessionExpired } = useAuth();
  const location = useLocation();

  if (!user) {
    const state: AuthLocationState = sessionExpired
      ? { from: location, sessionExpired: true }
      : { from: location };
    return <Navigate to="/login" state={state} replace />;
  }

  return <Outlet />;
}

function RedirectIfAuthed() {
  const { user } = useAuth();
  const location = useLocation();

  if (user) {
    const from = (location.state as AuthLocationState | null)?.from;
    return <Navigate to={from ?? "/search"} state={from?.state} replace />;
  }

  return <Outlet />;
}

function App() {
  const { loading } = useAuth();

  if (loading) {
    return (
      <main className="app-loading" role="status">
        <p>Loading…</p>
      </main>
    );
  }

  return (
    <AppErrorBoundary>
      <Routes>
        <Route element={<RedirectIfAuthed />}>
          <Route path="/login" element={<AuthForm mode="login" />} />
          <Route path="/signup" element={<AuthForm mode="register" />} />
        </Route>

        <Route element={<MainLayout />}>
          <Route path="/" element={<Navigate to="/search" replace />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/books/*" element={<BookDetailsPage />} />

          <Route element={<RequireAuth />}>
            <Route path="/personal-library" element={<PersonalLibraryPage />} />
            <Route
              path="/personal-library/collections/:collectionId"
              element={<CollectionDetailsPage />}
            />
            <Route path="/import" element={<ImportBooksPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/search" replace />} />
        </Route>
      </Routes>
    </AppErrorBoundary>
  );
}

export default App;

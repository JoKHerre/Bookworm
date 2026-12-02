import { useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import type { AuthLocationState } from "../routes";
import { useAuth } from "../auth/useAuth";
import { SCPL_BRANCHES } from "../../shared/branches";
import { useHomeBranch } from "../library/useHomeBranch";
import "./Header.css";

function Header() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [branch, setBranch] = useHomeBranch();
  // after logging in, come back to the page the user was on
  const loginState: AuthLocationState = { from: location };
  // collection pages and import are part of the library section
  const libraryCurrent =
    location.pathname === "/personal-library"
      ? "page"
      : location.pathname === "/import" ||
          location.pathname.startsWith("/personal-library/")
        ? "true"
        : undefined;

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      await logout();
    } catch {
      setLogoutError("Could not log out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <header className="site-header">
      <Link className="site-logo" to="/">
        Bookworm
      </Link>

      <nav className="main-nav" aria-label="Main navigation">
        <select
          className="nav-branch-select"
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          aria-label="Home branch"
        >
          <option value="">All branches</option>
          {SCPL_BRANCHES.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <NavLink to="/search">Discover</NavLink>
        <Link to="/personal-library" aria-current={libraryCurrent}>
          My Library
        </Link>
        {user ? (
          <button
            className="nav-auth-button"
            type="button"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
          >
            {loggingOut ? "Logging out…" : "Log out"}
          </button>
        ) : (
          <Link to="/login" state={loginState}>
            Log in
          </Link>
        )}
      </nav>
      {logoutError && (
        <p className="site-header-error" role="alert">
          {logoutError}
        </p>
      )}
    </header>
  );
}

export default Header;

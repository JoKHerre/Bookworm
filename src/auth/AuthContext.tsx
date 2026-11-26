import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { type Credentials, type PublicUser } from "../../shared/auth";
import * as authApi from "../api/auth";
import { onUnauthorized } from "../api/client";
import { AuthContext, type AuthContextValue } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    let active = true;
    authApi
      .getCurrentUser()
      .catch(() => null)
      .then((loadedUser) => {
        if (active) setUser(loadedUser);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // a 401 from any other request means the session has ended
  useEffect(() => {
    onUnauthorized(() => {
      setUser(null);
      setSessionExpired(true);
    });
    return () => onUnauthorized(null);
  }, []);

  const login = useCallback(async (credentials: Credentials) => {
    setUser(await authApi.login(credentials));
    setSessionExpired(false);
  }, []);

  const register = useCallback(async (credentials: Credentials) => {
    setUser(await authApi.register(credentials));
    setSessionExpired(false);
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout();
    setUser(null);
    setSessionExpired(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      sessionExpired,
      login,
      register,
      logout,
    }),
    [user, loading, sessionExpired, login, register, logout],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

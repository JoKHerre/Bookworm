import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { SavedBook } from "../../shared/library";
import type { ReadingStatus } from "../../shared/readingStatus";
import { ApiRequestError, errorMessage } from "../api/client";
import {
  getLibrary,
  saveBook as requestSave,
  updateReadingStatus as requestReadingStatus,
} from "../api/library";
import { useAuth } from "../auth/useAuth";
import type { AuthLocationState, PendingActionState } from "../routes";

// Send a logged-out user to log in, carrying the action they started so the
// page they come back to can finish it.
export function useLoginToFinish() {
  const location = useLocation();
  const navigate = useNavigate();

  return useCallback(
    (pending: PendingActionState = {}) => {
      const from = {
        ...location,
        state: { ...(location.state as object | null), ...pending },
      };
      const state: AuthLocationState = { from };
      void navigate("/login", { state });
    },
    [location, navigate],
  );
}

// Run `finish` once with the pending action named by `key`, after login, then
// drop it from the history entry so a refresh or Back doesn't repeat it.
export function usePendingAction<K extends keyof PendingActionState>(
  key: K,
  finish: (value: NonNullable<PendingActionState[K]>) => void,
) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as PendingActionState | null;
  const pending = state?.[key];
  const finishedRef = useRef(false);

  useEffect(() => {
    if (pending === undefined) {
      finishedRef.current = false;
      return;
    }
    if (!user || finishedRef.current) return;
    finishedRef.current = true;
    const rest: Record<string, unknown> = { ...state };
    delete rest[key];
    void navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: rest,
    });
    finish(pending as NonNullable<PendingActionState[K]>);
  }, [user, pending, state, key, location, navigate, finish]);
}

interface SavedBooksState {
  userId: number;
  saved: Map<string, SavedBook>;
  busyKeys: ReadonlySet<string>;
  errors: Record<string, string>;
}

const EMPTY_MAP = new Map<string, SavedBook>();
const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_ERRORS: Record<string, string> = {};

function emptyState(userId: number): SavedBooksState {
  return {
    userId,
    saved: new Map(),
    busyKeys: new Set(),
    errors: {},
  };
}

// The signed-in user's saved books by book key, with save and status updates.
// Logged out, saving sends the user to log in and finishes the save after.
export function useSavedBooks() {
  const { user } = useAuth();
  const loginToFinish = useLoginToFinish();
  const userId = user?.id;
  const activeUserRef = useRef(userId);
  const [state, setState] = useState<SavedBooksState | null>(null);

  useEffect(() => {
    activeUserRef.current = userId;
  }, [userId]);

  const currentState = state && state.userId === userId ? state : null;
  const saved = currentState?.saved ?? EMPTY_MAP;
  const busyKeys = currentState?.busyKeys ?? EMPTY_SET;
  const errors = currentState?.errors ?? EMPTY_ERRORS;

  const updateForUser = useCallback(
    (forUser: number, updater: (prev: SavedBooksState) => SavedBooksState) => {
      if (activeUserRef.current !== forUser) return;
      setState((prev) =>
        updater(prev && prev.userId === forUser ? prev : emptyState(forUser)),
      );
    },
    [],
  );

  // merge, so a save that finished while the library loaded isn't lost
  const loadLibrary = useCallback(
    (forUser: number, signal?: AbortSignal) =>
      getLibrary(signal).then(({ books }) => {
        if (signal?.aborted || activeUserRef.current !== forUser) return;
        updateForUser(forUser, (prev) => {
          const next = new Map(prev.saved);
          for (const book of books) next.set(book.bookKey, book);
          return { ...prev, saved: next };
        });
      }),
    [updateForUser],
  );

  useEffect(() => {
    if (userId === undefined) return;
    const controller = new AbortController();
    // without the library, books just show as not saved yet
    void loadLibrary(userId, controller.signal).catch(() => {});
    return () => controller.abort();
  }, [userId, loadLibrary]);

  const setBusy = useCallback(
    (forUser: number, bookKey: string, busy: boolean) => {
      updateForUser(forUser, (prev) => {
        const next = new Set(prev.busyKeys);
        if (busy) next.add(bookKey);
        else next.delete(bookKey);
        return { ...prev, busyKeys: next };
      });
    },
    [updateForUser],
  );

  const setError = useCallback(
    (forUser: number, bookKey: string, message: string) => {
      updateForUser(forUser, (prev) => {
        const next = { ...prev.errors };
        if (message) next[bookKey] = message;
        else delete next[bookKey];
        return { ...prev, errors: next };
      });
    },
    [updateForUser],
  );

  const save = useCallback(
    async (bookKey: string) => {
      if (userId === undefined) {
        loginToFinish({ pendingSave: bookKey });
        return;
      }
      const forUser = userId;
      setBusy(forUser, bookKey, true);
      setError(forUser, bookKey, "");
      try {
        const book = await requestSave(bookKey);
        updateForUser(forUser, (prev) => ({
          ...prev,
          saved: new Map(prev.saved).set(bookKey, {
            id: book.id,
            bookKey,
            readingStatus: "to_be_read",
            createdAt: book.createdAt,
          }),
        }));
      } catch (err) {
        // already saved elsewhere: pick up that copy instead of an error
        if (err instanceof ApiRequestError && err.status === 409) {
          await loadLibrary(forUser).catch(() => {});
        } else {
          setError(
            forUser,
            bookKey,
            errorMessage(err, {
              fallback: "Could not save this book.",
              byStatus: {
                401: "Your session has expired. Please log in again.",
              },
              useServerMessage: true,
            }),
          );
        }
      } finally {
        setBusy(forUser, bookKey, false);
      }
    },
    [userId, loginToFinish, loadLibrary, setBusy, setError, updateForUser],
  );

  usePendingAction("pendingSave", save);

  async function setReadingStatus(
    bookKey: string,
    readingStatus: ReadingStatus,
  ) {
    if (userId === undefined) return;
    const forUser = userId;
    const book = saved.get(bookKey);
    if (!book) return;
    setBusy(forUser, bookKey, true);
    setError(forUser, bookKey, "");
    updateForUser(forUser, (prev) => ({
      ...prev,
      saved: new Map(prev.saved).set(bookKey, { ...book, readingStatus }),
    }));
    try {
      await requestReadingStatus(book.id, readingStatus);
    } catch (err) {
      updateForUser(forUser, (prev) => ({
        ...prev,
        saved: new Map(prev.saved).set(bookKey, book),
      }));
      setError(
        forUser,
        bookKey,
        errorMessage(err, {
          fallback: "Could not update this book's reading status.",
        }),
      );
    } finally {
      setBusy(forUser, bookKey, false);
    }
  }

  function rememberSavedBook(book: SavedBook) {
    if (userId === undefined) return;
    updateForUser(userId, (prev) => {
      const nextErrors = { ...prev.errors };
      delete nextErrors[book.bookKey];
      return {
        ...prev,
        saved: new Map(prev.saved).set(book.bookKey, book),
        errors: nextErrors,
      };
    });
  }

  return { saved, busyKeys, errors, save, setReadingStatus, rememberSavedBook };
}

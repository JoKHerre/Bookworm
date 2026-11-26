import { useEffect, useRef, useState } from "react";
import { sortGenres } from "../../shared/interests";
import type { BookGenre } from "../../shared/books";
import { getInterests, saveInterests } from "../api/interests";
import { useAuth } from "../auth/useAuth";

interface InterestsState {
  userId: number;
  genres: BookGenre[] | null; // null when they failed to load
  saved: BookGenre[] | null; // the confirmed list once no save is running
  error: string;
}

// The genres the signed-in user likes. genres is null until they load, and
// stays null when logged out. savedGenres skips changes still being saved.
export function useInterests() {
  const { user } = useAuth();
  const userId = user?.id;
  const activeUserRef = useRef(userId);
  const [state, setState] = useState<InterestsState | null>(null);
  const confirmedRef = useRef<BookGenre[]>([]); // the last list the server confirmed
  const savingRef = useRef(false);
  const queuedRef = useRef<BookGenre[] | null>(null); // changed while saving
  const saveGenerationRef = useRef(0);

  // state left over from another user is ignored
  const current = state && state.userId === userId ? state : null;
  const genres = current?.genres ?? null;

  useEffect(() => {
    activeUserRef.current = userId;
    saveGenerationRef.current += 1;
    confirmedRef.current = [];
    savingRef.current = false;
    queuedRef.current = null;
    if (userId === undefined) return;

    const controller = new AbortController();
    getInterests(controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted || activeUserRef.current !== userId) {
          return;
        }
        confirmedRef.current = loaded;
        setState({ userId, genres: loaded, saved: loaded, error: "" });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || activeUserRef.current !== userId) {
          return;
        }
        setState({
          userId,
          genres: null,
          saved: null,
          error:
            err instanceof Error ? err.message : "Could not load your genres.",
        });
      });
    return () => {
      controller.abort();
      saveGenerationRef.current += 1;
    };
  }, [userId]);

  function save(list: BookGenre[], forUser: number) {
    savingRef.current = true;
    const generation = saveGenerationRef.current;
    saveInterests(list)
      .then((saved) => {
        if (
          saveGenerationRef.current !== generation ||
          activeUserRef.current !== forUser
        ) {
          return;
        }
        confirmedRef.current = saved;
        const queued = queuedRef.current;
        queuedRef.current = null;
        if (queued) {
          save(queued, forUser);
          return;
        }
        savingRef.current = false;
        setState({ userId: forUser, genres: saved, saved, error: "" });
      })
      .catch((err: unknown) => {
        if (
          saveGenerationRef.current !== generation ||
          activeUserRef.current !== forUser
        ) {
          return;
        }
        savingRef.current = false;
        queuedRef.current = null;
        const saved = confirmedRef.current;
        setState({
          userId: forUser,
          genres: saved,
          saved,
          error:
            err instanceof Error ? err.message : "Could not save your genres.",
        });
      });
  }

  function toggle(genre: BookGenre) {
    if (!genres || userId === undefined) return;
    const next = genres.includes(genre)
      ? genres.filter((value) => value !== genre)
      : sortGenres([...genres, genre]);
    setState((prev) => prev && { ...prev, genres: next, error: "" });

    // changes made during a save go out together once it finishes
    if (savingRef.current) queuedRef.current = next;
    else save(next, userId);
  }

  return {
    genres,
    savedGenres: current?.saved ?? null,
    error: current?.error ?? "",
    toggle,
  };
}

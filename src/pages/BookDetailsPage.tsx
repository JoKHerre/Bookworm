import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router";
import {
  libraryCatalogRecordUrl,
  type AvailabilityResponse,
} from "../../shared/availability";
import type { BookDetails } from "../../shared/books";
import { MAX_TITLE_SEARCH_LENGTH } from "../../shared/titleSearch";
import { getBookDetails, getBookAvailability } from "../api/books";
import BookCollectionAssignment from "../components/BookCollectionAssignment";
import "../components/Select.css";
import BookISBNSection from "../components/BookISBNSection";
import BookNotesSection from "../components/BookNotesSection";
import SimilarBooks from "../components/SimilarBooks";
import { bookDetailsPath, type BookDetailsLocationState } from "../routes";
import { getRatings, saveRating } from "../api/ratings";
import {
  useLoginToFinish,
  usePendingAction,
  useSavedBooks,
} from "../library/useSavedBooks";
import {
  READING_STATUS_OPTIONS,
  type ReadingStatus,
} from "../../shared/readingStatus";
import StarRating from "../components/StarRating";
import { useAuth } from "../auth/useAuth";
import "./BookDetailsPage.css";
import { summaryParagraphs } from "./bookSummary";
import SimilarAtLibrarySection from "../components/SimilarAtLibrarySection";
import { useHomeBranch } from "../library/useHomeBranch";

function BookDetailsPage() {
  const params = useParams();
  const bookKey = `/${params["*"] ?? ""}`;

  // Reset the BookDetailsContent component whenever the bookKey changes.
  return <BookDetailsContent key={bookKey} bookKey={bookKey} />;
}

function BookDetailsContent({ bookKey }: { bookKey: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const backLabel =
    (location.state as BookDetailsLocationState | null)?.backLabel ?? "Back";

  const state = location.state as BookDetailsLocationState | null;
  const searchBook =
    state?.searchBook?.key === bookKey ? state.searchBook : undefined;

  function onBack() {
    if (location.key === "default") {
      navigate("/search");
    } else {
      navigate(-1);
    }
  }

  const [book, setBook] = useState<BookDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { saved, busyKeys, errors, save, setReadingStatus, rememberSavedBook } =
    useSavedBooks();
  const savedBook = saved.get(bookKey);
  const savingBook = busyKeys.has(bookKey);
  const loginToFinish = useLoginToFinish();
  const userId = user?.id;
  const [ratingState, setRatingState] = useState<{
    userId: number | undefined;
    value: number | null;
    message: string;
    isError: boolean;
  }>({ userId, value: null, message: "", isError: false });
  const [ratingSaving, setRatingSaving] = useState(false);
  const rating = ratingState.userId === userId ? ratingState.value : null;
  const ratingMessage =
    ratingState.userId === userId ? ratingState.message : "";
  const ratingIsError =
    ratingState.userId === userId ? ratingState.isError : false;

  const [availability, setAvailability] = useState<AvailabilityResponse>();
  const [availabilityError, setAvailabilityError] = useState<string | null>(
    null,
  );
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const hasSearchAuthors = Boolean(searchBook?.author_name?.length);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    getBookDetails(bookKey, signal, !hasSearchAuthors)
      .then((data) => {
        if (!signal.aborted) setBook(data);
      })
      .catch((err) => {
        if (!signal.aborted) {
          setError(
            err instanceof Error ? err.message : "Unable to load book details",
          );
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [bookKey, hasSearchAuthors]);

  const hasBook = Boolean(book);
  useEffect(() => {
    if (loading || !hasBook) return;
    const controller = new AbortController();
    const { signal } = controller;

    getBookAvailability(bookKey, signal)
      .then((data) => {
        if (!signal.aborted) setAvailability(data);
      })
      .catch((err) => {
        if (!signal.aborted) {
          setAvailabilityError(
            err instanceof Error ? err.message : "Unable to check availability",
          );
        }
      });

    return () => controller.abort();
  }, [bookKey, loading, hasBook, availabilityAttempt]);

  useEffect(() => {
    if (userId === undefined) return;
    const controller = new AbortController();

    getRatings(controller.signal, bookKey)
      .then((ratings) => {
        if (controller.signal.aborted) return;
        const existing = ratings.find((r) => r.bookKey === bookKey);
        if (existing) {
          setRatingState((current) =>
            current.userId === userId && current.value !== null
              ? current
              : {
                  userId,
                  value: existing.rating,
                  message: "",
                  isError: false,
                },
          );
        }
      })
      .catch(() => {
        // a missing rating just leaves the control empty
      });

    return () => controller.abort();
  }, [bookKey, userId]);

  function retryAvailability() {
    setAvailability(undefined);
    setAvailabilityError(null);
    setAvailabilityAttempt((attempt) => attempt + 1);
  }

  async function handleRate(newRating: number) {
    if (!user) {
      loginToFinish({ pendingRating: newRating });
      return;
    }
    if (ratingSaving) return;
    const forUser = user.id;
    const previousRating = rating;
    setRatingState({
      userId: forUser,
      value: newRating,
      message: "",
      isError: false,
    });
    setRatingSaving(true);

    try {
      await saveRating(bookKey, newRating);
      setRatingState({
        userId: forUser,
        value: newRating,
        message: "Rating saved.",
        isError: false,
      });
    } catch (err) {
      setRatingState({
        userId: forUser,
        value: previousRating,
        message:
          err instanceof Error ? err.message : "Could not save your rating.",
        isError: true,
      });
    } finally {
      setRatingSaving(false);
    }
  }

  usePendingAction("pendingRating", handleRate);

  const description =
    typeof book?.description === "string"
      ? book.description
      : book?.description?.value;
  const summary = description ? summaryParagraphs(description) : [];

  const coverId = book?.covers?.[0] ?? searchBook?.cover_i;
  const coverUrl = coverId
    ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`
    : null;

  const title = book?.title ?? searchBook?.title ?? "Book details";
  const catalogRecord =
    availability?.status === "matched" ? availability.availability : null;
  const [homeBranch] = useHomeBranch();
  const branches = Object.entries(catalogRecord?.branches ?? {}); // full list, unfiltered
  const homeCounts = homeBranch
    ? catalogRecord?.branches[homeBranch]
    : undefined;

  let homeStatus = "";
  if (homeBranch) {
    if (availabilityError) {
      homeStatus = `Couldn’t check at this branch.`;
    } else if (availability === undefined) {
      homeStatus = `Checking...`;
    } else if (availability.status === "not_found") {
      homeStatus = "Not found in the library catalog.";
    } else if (availability.status === "incomplete") {
      homeStatus = `Couldn’t finish checking.`;
    } else if (homeCounts) {
      homeStatus = `${homeCounts.available} of ${homeCounts.total} available`;
    } else if (branches.length === 0) {
      homeStatus = "No physical copies.";
    } else {
      homeStatus = `Not held at this branch.`;
    }
  }
  const catalogMetadata = [catalogRecord?.author, catalogRecord?.format]
    .filter(Boolean)
    .join(" · ");
  const canRetryAvailability =
    Boolean(availabilityError) ||
    (availability?.status === "incomplete" &&
      availability.reason === "deadline");

  const backButton = (
    <button className="back-button" type="button" onClick={onBack}>
      {backLabel}
    </button>
  );

  // a merged book loads under its new key, so move the page there
  if (book && book.key !== bookKey) {
    return (
      <Navigate
        to={`${bookDetailsPath(book.key)}${location.hash}`}
        replace
        state={location.state}
      />
    );
  }

  // with nothing to show about the book, show only what went wrong
  if (error && !searchBook) {
    return (
      <main className="book-details">
        {backButton}
        <section className="book-details-load-error" role="alert">
          <h1 className="book-details-title">We couldn’t load this book</h1>
          <p>{error}</p>
        </section>
      </main>
    );
  }

  return (
    <main className="book-details" aria-busy={loading}>
      {backButton}

      <section className="book-header">
        <div className="book-cover-frame">
          {coverUrl ? (
            <img
              className="book-cover"
              src={coverUrl}
              alt={`Cover of ${title}`}
            />
          ) : (
            <div
              className="book-cover-placeholder"
              role="img"
              aria-label={`Cover unavailable for ${title}`}
            >
              <span>Cover unavailable</span>
            </div>
          )}
        </div>

        <div className="book-info">
          <div>
            <h1 className="book-details-title">{title}</h1>

            <p className="book-details-author">
              {searchBook?.author_name?.join(", ") ||
                book?.authors.join(", ") ||
                "Unknown author"}
            </p>
          </div>
          <div className="book-rating-group">
            <StarRating
              value={rating}
              onChange={(value) => void handleRate(value)}
              disabled={ratingSaving || loading || !book}
            />
            {ratingMessage && (
              <p
                className={
                  ratingIsError ? "book-rating-error" : "book-rating-status"
                }
                role={ratingIsError ? "alert" : "status"}
              >
                {ratingMessage}
              </p>
            )}
          </div>
          <section
            className="book-save-group"
            aria-labelledby="book-save-heading"
          >
            <h2 id="book-save-heading">Save and organize</h2>
            {savedBook ? (
              <label className="saved-book-status">
                <span>In your library</span>
                <select
                  className="book-select"
                  value={savedBook.readingStatus}
                  aria-busy={savingBook}
                  disabled={savingBook}
                  onChange={(event) =>
                    void setReadingStatus(
                      bookKey,
                      event.target.value as ReadingStatus,
                    )
                  }
                >
                  {READING_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <button
                className="save-library-button"
                type="button"
                onClick={() => void save(bookKey)}
                disabled={savingBook || loading || !book}
              >
                {savingBook ? "Saving..." : "Save to My Library"}
              </button>
            )}
            {errors[bookKey] && <p role="alert">{errors[bookKey]}</p>}
            {user ? (
              <BookCollectionAssignment
                key={`${bookKey}:${user.id}`}
                bookKey={bookKey}
                title={title}
                onLogin={async () => {
                  await logout();
                  loginToFinish();
                }}
                onAdded={rememberSavedBook}
              />
            ) : (
              <button
                className="save-library-button"
                type="button"
                onClick={() => loginToFinish()}
              >
                Log in to organize
              </button>
            )}
          </section>
          {homeBranch && (
            <section className="home-branch-status" aria-live="polite">
              <h2>Availability at {homeBranch}</h2>
              <p role="status">{homeStatus}</p>
              <p className="home-branch-note">
                For availability at all other branches, check the Library
                Availability below.
              </p>
            </section>
          )}
        </div>
      </section>

      {error && (
        <p className="book-details-error" role="alert">
          {error}
        </p>
      )}

      {book && summary.length > 0 && (
        <section className="book-summary">
          <h2>Summary</h2>
          {summary.map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </section>
      )}

      {book && book.tags.length > 0 && (
        <section className="book-genres">
          <h2>Tags</h2>
          <div className="genre-list">
            {book.tags.map((tag) => (
              <span className="genre-tag" key={tag}>
                {tag}
              </span>
            ))}
          </div>
        </section>
      )}

      {!loading && !error && book && (
        <BookNotesSection
          bookKey={book.key}
          onLogin={() => loginToFinish()}
          focusOnMount={location.hash === "#my-notes"}
        />
      )}

      {book && (
        <section className="library-availability">
          <h2>Library Availability</h2>
          {availabilityError ? (
            <p role="alert">{availabilityError}</p>
          ) : availability === undefined ? (
            <p role="status">Checking library...</p>
          ) : availability.status === "not_found" ? (
            <p>
              {availability.reason === "no_isbns"
                ? "No ISBNs are available to check this book in the library catalog."
                : "No catalog match was found for the ISBNs checked."}
            </p>
          ) : availability.status === "incomplete" ? (
            <p role="status">
              {availability.reason === "deadline"
                ? "The library catalog check took too long to finish. A match may still exist."
                : "The library catalog check is incomplete. A match may still exist."}
            </p>
          ) : catalogRecord ? (
            <>
              <div className="library-record">
                <p className="library-record-title">
                  <a href={libraryCatalogRecordUrl(catalogRecord.bibid)}>
                    {catalogRecord.title}
                  </a>
                </p>
                {catalogMetadata && (
                  <p className="library-record-meta">{catalogMetadata}</p>
                )}
              </div>
              {branches.length === 0 ? (
                <p>
                  Branch availability is not reported for this catalog record.
                </p>
              ) : (
                <ul className="branches">
                  {branches.map(([name, branch]) => (
                    <li key={name}>
                      {name}: {branch.available} of {branch.total} available
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
          {canRetryAvailability && (
            <button
              className="availability-retry-button"
              type="button"
              onClick={retryAvailability}
            >
              Retry
            </button>
          )}
        </section>
      )}

      {book && <BookISBNSection bookKey={bookKey} />}
      {book && <SimilarBooks bookKey={bookKey} />}

      {book && (
        <SimilarAtLibrarySection
          key={`${book.title}-book`}
          title={book.title.slice(0, MAX_TITLE_SEARCH_LENGTH)}
          format="book"
          heading="Similar Books available at Santa Cruz Public Library"
        />
      )}
      {book && (
        <SimilarAtLibrarySection
          key={`${book.title}-ebook`}
          title={book.title.slice(0, MAX_TITLE_SEARCH_LENGTH)}
          format="ebook"
          heading="Similar eBooks available at Santa Cruz Public Library"
        />
      )}
    </main>
  );
}
export default BookDetailsPage;

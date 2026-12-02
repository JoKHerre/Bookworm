import { useEffect, useState } from "react";
import { libraryCatalogRecordUrl } from "../../shared/availability";
import type { BookFormat, TitleSearchResult } from "../../shared/titleSearch";
import { searchLibraryByTitle } from "../api/books";

function SimilarAtLibrarySection({
  title,
  format,
  heading,
}: {
  title: string;
  format: BookFormat;
  heading: string;
}) {
  const [results, setResults] = useState<TitleSearchResult[]>();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    searchLibraryByTitle(title, format, signal)
      .then((data) => {
        if (!signal.aborted) setResults(data.results);
      })
      .catch((err) => {
        if (!signal.aborted) {
          setError(err instanceof Error ? err.message : "Search failed");
        }
      });

    return () => controller.abort();
  }, [title, format, attempt]);

  function retry() {
    setResults(undefined);
    setError(null);
    setAttempt((value) => value + 1);
  }

  return (
    <section className="library-availability">
      <h2>{heading}</h2>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button
            className="availability-retry-button"
            type="button"
            onClick={retry}
          >
            Retry
          </button>
        </>
      ) : results === undefined ? (
        <p role="status">Searching library...</p>
      ) : results.length === 0 ? (
        <p>No titles found.</p>
      ) : (
        <ul className="library-records">
          {results.map((r) => {
            const meta = [r.author?.replace(/,$/, ""), r.format]
              .filter(Boolean)
              .join(" · ");
            return (
              <li className="library-record" key={r.bibid}>
                <p className="library-record-title">
                  <a href={libraryCatalogRecordUrl(r.bibid)}>{r.title}</a>
                </p>
                {meta && <p className="library-record-meta">{meta}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default SimilarAtLibrarySection;

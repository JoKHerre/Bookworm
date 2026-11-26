import type { BookSearchResult } from "../../shared/books";
import "./BookCard.css";

interface BookCardProps {
  book: BookSearchResult;
  onClick: () => void;
}

function BookCard({ book, onClick }: BookCardProps) {
  const coverUrl = book.cover_i
    ? `https://covers.openlibrary.org/b/id/${book.cover_i}-M.jpg`
    : null;

  return (
    <button
      type="button"
      className={coverUrl ? "book-card" : "book-card book-card--no-cover"}
      onClick={onClick}
      aria-label={`View details for ${book.title} by ${
        book.author_name?.join(", ") || "Unknown author"
      }`}
    >
      <span className="book-card-cover">
        {coverUrl ? (
          <img src={coverUrl} alt="" />
        ) : (
          <span className="book-card-placeholder" aria-hidden="true" />
        )}
      </span>

      <span className="book-card-info" aria-hidden="true">
        <span className="book-card-title">{book.title}</span>
        <span className="book-author">
          {book.author_name?.join(", ") || "Unknown author"}
        </span>
        {book.first_publish_year && (
          <span className="book-year">{book.first_publish_year}</span>
        )}
      </span>
    </button>
  );
}

export default BookCard;

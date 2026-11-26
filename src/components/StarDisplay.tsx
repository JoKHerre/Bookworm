import { MAX_RATING } from "../../shared/ratings";
import "./StarRating.css";

// read-only display of a 1-5 rating, e.g. on a library book card
function StarDisplay({ rating }: { rating: number }) {
  const clamped = Number.isFinite(rating)
    ? Math.max(0, Math.min(MAX_RATING, Math.round(rating)))
    : 0;
  return (
    <p
      className="star-display"
      role="img"
      aria-label={`Rated ${clamped} out of ${MAX_RATING} stars`}
    >
      <span aria-hidden="true">
        {"★".repeat(clamped)}
        <span className="star-display-empty">
          {"★".repeat(MAX_RATING - clamped)}
        </span>
      </span>
    </p>
  );
}

export default StarDisplay;

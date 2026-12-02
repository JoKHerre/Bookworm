import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { STATUS_CODES } from "node:http";
import cookieParser from "cookie-parser";
import { sql } from "drizzle-orm";
import { db } from "./db/index.ts";
import { loadSession } from "./auth/middleware.ts";
import { authRouter } from "./routes/auth.ts";
import { booksRouter } from "./routes/books.ts";
import { collectionsRouter } from "./routes/collections.ts";
import { interestsRouter } from "./routes/interests.ts";
import { libraryRouter } from "./routes/library.ts";
import { notesRouter } from "./routes/notes.ts";
import { ratingsRouter } from "./routes/ratings.ts";
import { recommendationsRouter } from "./routes/recommendations.ts";

// The API with all of its middleware and routes, but not listening. Tests
// mount this same app so they exercise the real route order.
export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.get("/api/health", async (_req: Request, res: Response) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });

  app.use("/api/notes", express.json({ strict: false }));
  app.use(express.json());
  app.use(cookieParser());
  app.use(loadSession);
  app.use("/api/auth", authRouter);
  app.use("/api/books", booksRouter);
  app.use("/api/library", libraryRouter);
  app.use("/api/notes", notesRouter);
  app.use("/api/collections", collectionsRouter);
  app.use("/api/ratings", ratingsRouter);
  app.use("/api/interests", interestsRouter);
  app.use("/api/recommendations", recommendationsRouter);

  app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  });

  // Catches anything thrown or rejected in a handler/middleware (e.g. DB down, malformed JSON) and replies with JSON.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const rawStatus = (err as { status?: unknown })?.status;
    const status =
      typeof rawStatus === "number" &&
      Number.isInteger(rawStatus) &&
      rawStatus >= 400 &&
      rawStatus <= 599
        ? rawStatus
        : 500;
    if (status >= 500) {
      console.error(err);
      res.status(status).json({ error: "Internal server error" });
      return;
    }
    // e.g. 413 "Payload Too Large" for an oversized body
    const reason = status === 400 ? undefined : STATUS_CODES[status];
    res.status(status).json({ error: reason ?? "Bad request" });
  });

  return app;
}

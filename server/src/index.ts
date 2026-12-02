import { createApp } from "./app.ts";
import { pool } from "./db/index.ts";
import { deleteExpiredSessions } from "./db/session.ts";

// Expired sessions are otherwise only removed when someone tries to use them.
// So clean up every hour
const HOUR_MS = 60 * 60 * 1000;
setInterval(() => {
  deleteExpiredSessions().catch((err) =>
    console.error("Failed to clean up sessions", err),
  );
}, HOUR_MS).unref();

const rawPort = process.env.PORT?.trim();
const port = rawPort ? Number(rawPort) : 3001;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}

const server = createApp().listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});

function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down`);
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

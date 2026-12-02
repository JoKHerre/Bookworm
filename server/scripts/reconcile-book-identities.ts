// Run explicitly after deployment to reconcile historical records in bulk.
// Ordinary library/collection/rating/note reads also reconcile that user's rows.
import { gt } from "drizzle-orm";

if (!process.env.DATABASE_URL)
  throw new Error("Set DATABASE_URL before reconciling book identities.");
const [{ db, pool }, { users }, { withBookIdentity }] = await Promise.all([
  import("../src/db/index.ts"),
  import("../src/db/schema.ts"),
  import("../src/services/bookIdentity.ts"),
]);

try {
  // Process one user at a time; each user's reconciliation is atomic. A failed
  // user can be retried without undoing users already processed successfully.
  let previousId = 0;
  while (true) {
    const batch = await db
      .select({ id: users.id })
      .from(users)
      .where(gt(users.id, previousId))
      .orderBy(users.id)
      .limit(100);
    if (!batch.length) break;
    for (const user of batch) {
      previousId = user.id;
      try {
        const unresolved = await withBookIdentity(
          user.id,
          [],
          async (_tx, _canonical, missing) => missing,
        );
        console.log(
          `Reconciled user ${user.id}; ${unresolved.length} unresolved work(s).`,
        );
        if (unresolved.length) {
          console.warn(
            `User ${user.id}: could not resolve ${unresolved.join(", ")}`,
          );
          process.exitCode = 1;
        }
      } catch (error) {
        console.error(`Could not reconcile user ${user.id}:`, error);
        process.exitCode = 1;
      }
    }
  }
} finally {
  await pool.end();
}

import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.ts";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
pool.on("error", (err) => {
  console.error("Unexpected idle Postgres client error:", err);
});
export const db = drizzle({ client: pool, schema });

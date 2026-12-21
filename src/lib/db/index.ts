import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { DDL } from "./ddl";
import { seed } from "./seed";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Hosted: Postgres (Neon) through DATABASE_URL, prepared once with `npm run db:setup`.
 * Local and tests: PGlite, which is real Postgres in-process, so nothing needs installing.
 */
async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    return drizzle(new Pool({ connectionString: url, max: 5 }), { schema }) as unknown as Db;
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = process.env.PGLITE_MEMORY ? new PGlite() : new PGlite("./.pglite");
  const db = drizzle(client, { schema }) as unknown as Db;
  await prepare(db);
  return db;
}

/** Creates the tables and loads the dataset. Safe to run again. */
export async function prepare(db: Db): Promise<void> {
  for (const statement of DDL) await db.execute(sql.raw(statement));
  await seed(db);
  await (await import("../auth")).seedDemoUsers(db); // imported late: auth depends on this module
}

// Kept on globalThis so dev-server reloads don't open a second connection.
const store = globalThis as { __twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  store.__twiggyDb ??= connect().catch((e) => {
    store.__twiggyDb = undefined;
    throw e;
  });
  return store.__twiggyDb;
}

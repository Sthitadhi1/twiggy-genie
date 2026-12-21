/** Creates the tables and loads the dataset into DATABASE_URL (or the local PGlite folder). */
import { getDb, prepare } from "../src/lib/db";

const db = await getDb();
await prepare(db);
console.log(`Database ready (${process.env.DATABASE_URL ? "DATABASE_URL" : "local .pglite"}).`);
process.exit(0);

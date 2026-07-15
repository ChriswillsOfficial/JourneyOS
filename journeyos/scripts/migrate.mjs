import { readFileSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import pg from "pg";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
for (const f of files) {
  console.log("applying", f);
  await pool.query(readFileSync(join(dir, f), "utf8"));
}
await pool.end();
console.log("migrations complete");

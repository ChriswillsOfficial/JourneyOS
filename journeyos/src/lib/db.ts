import { Pool } from "pg";

// Use Neon's POOLED connection string in DATABASE_URL (spec §2).
declare global {
  // eslint-disable-next-line no-var
  var _jospool: Pool | undefined;
}

export function db(): Pool {
  if (!global._jospool) {
    global._jospool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3, // serverless: keep tiny; Neon pooler handles fan-out
      ssl:
        process.env.PGSSL === "disable" ||
        /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")
          ? undefined
          : { rejectUnauthorized: false },
    });
  }
  return global._jospool;
}

/** Insert into raw_events; returns raw id, or null if duplicate (idempotent stop). */
export async function insertRaw(
  source_system: string,
  source_event_id: string | null,
  payload: unknown,
  headers?: Record<string, string>
): Promise<number | null> {
  const r = await db().query(
    `INSERT INTO raw_events (source_system, source_event_id, payload, headers)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (source_system, source_event_id) DO NOTHING
     RETURNING id`,
    [source_system, source_event_id, JSON.stringify(payload), headers ? JSON.stringify(headers) : null]
  );
  return r.rows[0]?.id ?? null;
}

export async function markRaw(id: number, status: string, error?: string) {
  await db().query(`UPDATE raw_events SET status=$2, error=$3 WHERE id=$1`, [
    id,
    status,
    error ?? null,
  ]);
}

import pg from 'pg';

export class GeminiCapacityError extends Error {
  readonly status = 429;
  constructor() { super('Shared Gemini minute budget reached. Retry after a minute.'); }
}

export function createMinuteBudget(now = Date.now) {
  let starts: number[] = [];
  return (limit: number) => {
    const time = now();
    starts = starts.filter(start => start > time - 60_000);
    if (starts.length >= limit) throw new GeminiCapacityError();
    starts.push(time);
  };
}

const localBudget = createMinuteBudget();
let pool: pg.Pool | undefined;
export async function reserveGemini(env: NodeJS.ProcessEnv) {
  const limit = Number(env.GEMINI_REQUESTS_PER_MINUTE ?? 15);
  if (!Number.isInteger(limit) || limit < 1 || limit > 15)
    throw new Error('GEMINI_REQUESTS_PER_MINUTE must be an integer from 1 to 15.');
  if (!env.DATABASE_URL) return localBudget(limit);
  pool ??= new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, allowExitOnIdle: true });
  return reserveDatabaseSlot(pool, limit);
}

export async function reserveDatabaseSlot(database: pg.Pool, limit: number) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(736498201)');
    await client.query("DELETE FROM gemini_dispatch WHERE started <= clock_timestamp() - interval '60 seconds'");
    const slot = await client.query('INSERT INTO gemini_dispatch (started) SELECT clock_timestamp() WHERE (SELECT count(*) FROM gemini_dispatch) < $1', [limit]);
    await client.query('COMMIT');
    if (!slot.rowCount) throw new GeminiCapacityError();
  } catch (error) {
    if (!(error instanceof GeminiCapacityError)) await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

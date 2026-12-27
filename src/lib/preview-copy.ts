// A preview reads production's copy of the tables and can never change it. Previews share the integration's POSTGRES_URL, and
// production's keys exist only in production, so without this a preview has no data at all. Every read runs in a transaction opened
// `read only`, so Postgres itself refuses a write; nothing here creates a schema or a table. The writers (durable-copy.ts
// writeDurable, snapshot.ts writeSnapshot, db.ts saveMemoryStore, run-sync.ts syncNow) ask isPreview() first and do nothing.
// No "server-only" import, so the tests can use it.
import type postgres from "postgres";
import type { SnapshotMeta } from "./snapshot";

/** The one copy a preview reads: production's. */
export const previewCopyName = (name: string) => `production:${name}`;

export const isPreview = (env: Record<string, string | undefined> = process.env) => env.VERCEL_ENV === "preview";

/** Runs `fn` in a transaction Postgres holds to reading, and checks that it really is before anything else runs in it. */
export async function readOnly<T>(sql: postgres.Sql, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin("read only", async (tx) => {
    const [mode] = await tx<Array<{ transaction_read_only: string }>>`show transaction_read_only`;
    if (mode?.transaction_read_only !== "on") throw new Error("the preview's transaction is not read only");
    return fn(tx);
  })) as T;
}

/** Which copy is the newest: one small row, read on every request in place of production's runtime cache pointer. */
export async function previewMeta(sql: postgres.Sql, name: string): Promise<SnapshotMeta | null> {
  return readOnly(sql, async (tx) => {
    const [row] = await tx<Array<{ meta: SnapshotMeta }>>`select meta from trc_dash.store_copies where name = ${previewCopyName(name)}`;
    return row?.meta ?? null;
  });
}

export async function previewCopy(sql: postgres.Sql, name: string): Promise<{ meta: SnapshotMeta; zipped: string } | null> {
  return readOnly(sql, async (tx) => {
    const [row] = await tx<Array<{ meta: SnapshotMeta; data: string }>>`select meta, data from trc_dash.store_copies where name = ${previewCopyName(name)}`;
    return row ? { meta: row.meta, zipped: row.data } : null;
  });
}

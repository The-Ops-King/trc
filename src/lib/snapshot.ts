// The in-memory store's copy between servers and syncs (store.ts), kept in Vercel's runtime cache: the tables' rows, gzipped, in
// pieces under the cache's 2 MB item limit. A pointer names the newest copy; its pieces are written first and the pointer last, so a
// reader never sees half a copy. The runtime cache is a cache, not storage: Vercel may drop an entry, and then the next sync reads
// every source again (the sync's first-run path). Nothing in here exists nowhere else.
import { gunzipSync, gzipSync } from "node:zlib";
import { getCache } from "@vercel/functions";
import type { TableDump } from "./store.ts";
import { readDurable, writeDurable } from "./durable-copy";

/** Pieces stay well under the runtime cache's 2 MB item limit (base64 text). */
const PIECE_CHARS = 1_500_000;
/** Kept for 30 days: an hourly sync replaces it long before. */
const TTL_S = 30 * 86_400;

export type SnapshotMeta = { id: string; createdAt: string; pieces: number; bytes: number; rows: Record<string, number> };

const cache = () => getCache({ namespace: "trc-store" });

/** `name` is the copy's name (db.ts LIVE_COPY). */
const pointerKey = (name: string) => `${name}:pointer`;
const pieceKey = (name: string, id: string, i: number) => `${name}:${id}:${i}`;

export async function readPointer(name: string): Promise<SnapshotMeta | null> {
  const m = (await cache().get(pointerKey(name))) as SnapshotMeta | null;
  return m && typeof m.id === "string" && Number.isInteger(m.pieces) ? m : null;
}

/** The copy the pointer names, or null when there is none or a piece has gone (then the copy is unusable as a whole). */
export async function readSnapshot(name: string, meta?: SnapshotMeta | null): Promise<{ meta: SnapshotMeta; dump: TableDump } | null> {
  const m = meta === undefined ? await readPointer(name) : meta;
  if (!m) return null;
  const parts: string[] = [];
  for (let i = 0; i < m.pieces; i++) {
    const p = await cache().get(pieceKey(name, m.id, i));
    if (typeof p !== "string") {
      console.error(`[store] ${name}: copy ${m.id} piece ${i + 1} of ${m.pieces} is not in the runtime cache`);
      return null;
    }
    parts.push(p);
  }
  return { meta: m, dump: unzip(parts.join("")) };
}

const unzip = (zipped: string) => JSON.parse(gunzipSync(Buffer.from(zipped, "base64")).toString("utf8")) as TableDump;

/** The copy kept in Supabase (durable-copy.ts), for when the runtime cache's is gone or incomplete. Null when there is none or it can't be read. */
export async function readDurableSnapshot(name: string): Promise<{ meta: SnapshotMeta; dump: TableDump } | null> {
  try {
    const d = await readDurable(name);
    return d ? { meta: d.meta, dump: unzip(d.zipped) } : null;
  } catch (err) {
    console.error(`[store] ${name}: durable copy unreadable: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

export async function writeSnapshot(name: string, dump: TableDump, now = new Date()): Promise<SnapshotMeta> {
  const zipped = gzipSync(Buffer.from(JSON.stringify(dump), "utf8")).toString("base64");
  const id = `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const pieces = Math.max(1, Math.ceil(zipped.length / PIECE_CHARS));
  for (let i = 0; i < pieces; i++) {
    await cache().set(pieceKey(name, id, i), zipped.slice(i * PIECE_CHARS, (i + 1) * PIECE_CHARS), { ttl: TTL_S, name: "" });
  }
  const rows = Object.fromEntries(Object.entries(dump.tables).map(([t, j]) => [t, countRows(j)]));
  const meta: SnapshotMeta = { id, createdAt: now.toISOString(), pieces, bytes: zipped.length, rows };
  await cache().set(pointerKey(name), meta, { ttl: TTL_S, name: "" });
  // the durable copy last: a failure here leaves the cache's copy in use, and is logged as an error (Vercel runtime errors)
  await writeDurable(name, meta, zipped).then(
    (ok) => { if (!ok) console.error(`[store] ${name}: durable copy not saved: no Supabase connection (POSTGRES_URL)`); },
    (err) => console.error(`[store] ${name}: durable copy not saved: ${err instanceof Error ? err.message : String(err)}`),
  );
  return meta;
}

/** Rows in a JSON array (for the log): parsed, since a cheap count of top-level objects can't be done by string search. */
function countRows(json: string): number {
  try { const a = JSON.parse(json) as unknown[]; return a.length; } catch { return -1; }
}

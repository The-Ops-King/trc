// The schema's migrations (db/migrations/*.sql), in order. The in-memory store (store.ts) builds its schema from these, the same
// files Supabase was migrated with, so every view and rule is the one the dashboard has always run. No "server-only" import, so the
// tests can use it. next.config.ts traces db/migrations into every server bundle.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export type Migration = { name: string; sql: string };

let cached: Promise<Migration[]> | null = null;

/** Every migration file, sorted by name (001_…, 002_…). Read once per server. */
// The paths are written out in full at each call so the build traces only db/migrations, not the whole project.
export function migrations(): Promise<Migration[]> {
  cached ??= (async () => {
    const files = (await readdir(join(process.cwd(), "db", "migrations"))).filter((f) => f.endsWith(".sql")).sort();
    return Promise.all(files.map(async (name) => ({ name, sql: await readFile(join(process.cwd(), "db", "migrations", name), "utf8") })));
  })();
  return cached;
}

// TEMPORARY, removed before this branch is finished: on a preview, production's rows with every name, email, phone, id and free text
// replaced (preview-rows.ts), so /v2 can be built on real numbers without anyone's details leaving the app. 404 everywhere else.
import { createHmac } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readDurableSnapshot } from "@/lib/snapshot";
import { LIVE_COPY } from "@/lib/db";
import { isPreview } from "@/lib/preview-copy";
import { maskRows } from "@/lib/preview-rows";

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isPreview()) return new Response("Not found", { status: 404 });
  const headers = { "Cache-Control": "private, no-store" };
  // which settings this preview has: yes or no only, never a value
  const has = Object.fromEntries(["POSTGRES_URL", "DASHBOARD_PASSWORD", "GHL_PIT", "WHOP_API_KEY", "META_ACCESS_TOKEN"].map((k) => [k, !!process.env[k]?.trim()]));
  const snap = await readDurableSnapshot(LIVE_COPY);
  if (!snap) return Response.json({ error: "production's copy could not be read", has }, { status: 502, headers });
  // the same labels for one deployment, so tables fetched apart still join; the salt itself is never shown
  const salt = createHmac("sha256", process.env.POSTGRES_URL ?? "").update(`rows:${process.env.VERCEL_DEPLOYMENT_ID ?? ""}`).digest("hex");
  const only = new URL(request.url).searchParams.get("tables")?.split(",");
  if (!only) return Response.json({ createdAt: snap.meta.createdAt, rows: snap.meta.rows, has, bytes: Object.fromEntries(Object.entries(snap.dump.tables).map(([t, j]) => [t, j.length])) }, { headers });
  const dump = maskRows(snap.dump, salt);
  const body = gzipSync(JSON.stringify({ migrations: dump.migrations, tables: Object.fromEntries(Object.entries(dump.tables).filter(([t]) => only.includes(t))) }));
  return new Response(new Uint8Array(body), { headers: { ...headers, "Content-Type": "application/gzip" } });
}

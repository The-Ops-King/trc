// qs() returns the bare query string, so every URL built with it needs its own "?". ghl.ts imports server-only and can't be loaded
// here, so this reads the source: on 2026-12-18 listOrders shipped as `/payments/orders${qs(...)}` and GHL answered 404 every sync.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("every URL built with qs() puts a ? before it", () => {
  const dir = new URL(".", import.meta.url);
  const bad: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
    readFileSync(new URL(f, dir), "utf8").split("\n").forEach((line, i) => {
      for (const m of line.matchAll(/(.)\$\{qs\(/g)) if (m[1] !== "?" && m[1] !== "&") bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

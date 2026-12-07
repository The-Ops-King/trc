// Comparing what the dashboard computes from two stores (shadow.ts). Pure, for the tests.

export type Difference = { path: string; live: unknown; shadow: unknown };

/**
 * A value as plain data to compare: dates as ISO text, numbers to the cent (Postgres' numeric and float sums can differ in the last
 * digit), Sets and Maps as sorted arrays and objects, and arrays of rows sorted, since rows with equal sort keys come back in any order.
 */
export function normalize(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : String(v);
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Set) return [...v].map(normalize).sort(byJson);
  if (v instanceof Map) {
    const entries: Array<[string, unknown]> = [...v.entries()].map(([k, x]) => [String(k), normalize(x)]);
    return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  if (Array.isArray(v)) {
    const xs = v.map(normalize);
    return xs.some((x) => x !== null && typeof x === "object") ? xs.sort(byJson) : xs;
  }
  if (typeof v === "object") {
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, normalize((v as Record<string, unknown>)[k])]));
  }
  return v;
}

const byJson = (a: unknown, b: unknown) => { const x = JSON.stringify(a), y = JSON.stringify(b); return x < y ? -1 : x > y ? 1 : 0; };

/** Every place the two differ, as paths ("webinar 7d all.totals.ad_spend"). An array whose length differs is one difference. */
export function diffValues(live: unknown, shadow: unknown): Difference[] {
  const out: Difference[] = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) { out.push({ path: `${path}.length`, live: a.length, shadow: b.length }); return; }
      a.forEach((x, i) => walk(x, b[i], `${path}[${i}]`));
      return;
    }
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
      return;
    }
    out.push({ path, live: a ?? null, shadow: b ?? null });
  };
  walk(normalize(live), normalize(shadow), "");
  return out;
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { diffValues } from "./shadow-core.ts";

test("equal data in another row order, with float noise, is no difference", () => {
  const a = { totals: { cash: 1000.004, at: new Date("2026-12-01T00:00:00Z") }, rows: [{ id: 2 }, { id: 1 }], s: new Set(["b", "a"]) };
  const b = { totals: { cash: 1000.001, at: new Date("2026-12-01T00:00:00Z") }, rows: [{ id: 1 }, { id: 2 }], s: new Set(["a", "b"]) };
  assert.deepEqual(diffValues(a, b), []);
});

test("a different number is reported at its path", () => {
  assert.deepEqual(diffValues({ w: { totals: { registrants: 10 } } }, { w: { totals: { registrants: 11 } } }),
    [{ path: "w.totals.registrants", live: 10, shadow: 11 }]);
});

test("a missing row is one difference, not one per row after it", () => {
  assert.deepEqual(diffValues({ r: [{ id: 1 }, { id: 2 }] }, { r: [{ id: 1 }] }), [{ path: "r.length", live: 2, shadow: 1 }]);
});

test("a key only one side has is reported", () => {
  assert.deepEqual(diffValues({ a: 1 }, { a: 1, b: 2 }), [{ path: "b", live: null, shadow: 2 }]);
});

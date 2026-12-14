import { test } from "node:test";
import assert from "node:assert/strict";
import { baseFor, keepsLocal, maySave } from "./store-copy-core.ts";

test("a server whose copy lost a piece keeps its empty tables instead of reloading on every request", () => {
  const lost = { id: "mxnmlftgpe3ryi", lost: true };
  assert.equal(keepsLocal(lost, "mxnmlftgpe3ryi"), true);
  assert.equal(keepsLocal(lost, "newer"), false); // a run rebuilt it: load that
  assert.equal(keepsLocal({ id: null, lost: false }, "x"), false);
  assert.equal(keepsLocal({ id: "a", lost: false }, undefined), true);
  assert.equal(keepsLocal({ id: "a", lost: false }, null), true);
});

test("a full sync may save over a lost copy (2026-12-14: it never could, and the dash stayed empty)", () => {
  assert.deepEqual(maySave({ id: "mxnmlftgpe3ryi", lost: true }, "mxnmlftgpe3ryi", false), { ok: true });
});

test("a payments run never saves over a lost copy or an unreadable cache", () => {
  assert.equal(maySave({ id: "x", lost: true }, "x", true).ok, false);
  assert.equal(maySave({ id: "x", lost: false }, undefined, true).ok, false);
  assert.deepEqual(maySave({ id: "x", lost: false }, "x", true), { ok: true });
});

test("no run saves over a copy another run saved meanwhile", () => {
  assert.equal(maySave({ id: "a", lost: false }, "b", false).ok, false);
  assert.equal(maySave({ id: null, lost: false }, "b", false).ok, false);
  assert.deepEqual(maySave({ id: null, lost: false }, null, false), { ok: true });
  assert.deepEqual(maySave({ id: "a", lost: false }, undefined, false), { ok: true });
});

test("loaded from Supabase when the cache lost a piece: the same copy is whole, an older one waits for a full sync", () => {
  assert.deepEqual(baseFor("x", null, "x"), { id: "x", lost: false });
  assert.deepEqual(baseFor("x", null, "older"), { id: "x", lost: true });
  assert.deepEqual(baseFor("x", null, null), { id: "x", lost: true });
  assert.deepEqual(baseFor("x", "x", null), { id: "x", lost: false });
  // the cache emptied (pointer gone): the durable copy is used and the next run saves as the first copy
  assert.deepEqual(baseFor(null, null, "d"), { id: null, lost: false });
  assert.deepEqual(maySave(baseFor(null, null, "d"), null, true), { ok: true });
  // cache unreadable: the durable copy stands for itself
  assert.deepEqual(baseFor(undefined, null, "d"), { id: "d", lost: false });
});

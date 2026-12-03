import { test } from "node:test";
import assert from "node:assert/strict";
import { byWeek, endingOf, weekOf, type WordsRow } from "./call-words.ts";

const row = (o: Partial<WordsRow> & { slot: string }): WordsRow => ({
  id: o.id ?? o.slot, contact_id: null, name: null, slot_at: new Date(o.slot), closer: o.closer ?? "daniel", outcome: o.outcome ?? "showed",
  disposition: o.disposition ?? null, objection: null, objection_words: o.objection_words ?? null, want_most: o.want_most ?? null, recording_url: null,
});

test("weekOf: the LA Monday, even late Sunday night LA (already Monday UTC)", () => {
  assert.equal(weekOf(new Date("2026-12-03T17:00:00Z")), "2026-11-30");
  assert.equal(weekOf(new Date("2026-12-07T06:30:00Z")), "2026-11-30"); // Sun Dec 6, 10:30 PM PT
  assert.equal(weekOf(new Date("2026-12-07T09:00:00Z")), "2026-12-07");
});

test("endingOf", () => {
  assert.equal(endingOf("closed_won"), "won");
  assert.equal(endingOf("lost"), "open");
  assert.equal(endingOf("dq"), null);
  assert.equal(endingOf(null), null);
});

test("byWeek: counts every held call, lists only those with words that match the ending", () => {
  const rows = [
    row({ slot: "2026-12-01T18:00:00Z", disposition: "lost", objection_words: "I can't spend that without my husband" }),
    row({ slot: "2026-12-02T18:00:00Z", disposition: "closed_won", want_most: "Quit my job by summer" }),
    row({ slot: "2026-12-02T20:00:00Z", disposition: "follow_up" }),                              // held, no words
    row({ slot: "2026-12-02T22:00:00Z", outcome: "no_show", objection_words: "stray" }),           // not held: ignored
    row({ slot: "2026-11-24T18:00:00Z", disposition: "follow_up", want_most: "  ", objection_words: "timing" }),
  ];
  const open = byWeek(rows, { ending: "open", closer: null });
  assert.deepEqual(open.map((w) => [w.week, w.held, w.withWords, w.calls.length]), [["2026-11-30", 3, 2, 1], ["2026-11-23", 1, 1, 1]]);
  const all = byWeek(rows, { ending: "all", closer: null });
  assert.deepEqual(all[0]!.calls.map((c) => c.disposition), ["closed_won", "lost"]);
  assert.equal(byWeek(rows, { ending: "all", closer: "tiffany" }).length, 0);
});

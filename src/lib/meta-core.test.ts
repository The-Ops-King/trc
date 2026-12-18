import { test } from "node:test";
import assert from "node:assert/strict";
import { campaignKept, ruleKey } from "./meta-core.ts";

// Campaign names from the TRC ad account, Dec 10-13 2026.
const names = ["TOF Legacy Winners", "3 Day - TOF", "3 Day - TOF InitiateCheckout", "3 Day - TOF – Relaxed", "3 Day - BOF",
  "BOF Reg Catcher", "Standout CBO – Open – New Structure - Oct 4 – 2.0", "TOF Thunder", "Hammer Attend Web",
  "3 Day - TOF – Web Reg Prior to Dec 8 - ad 2 The Roller Coaster - The Standout System"];

test("meta campaigns: no rule keeps everything", () => {
  const kept = campaignKept({ campaignFilter: null, campaignExclude: null });
  assert.equal(names.filter(kept).length, names.length);
  assert.equal(kept(null), true);
});

test("meta campaigns: TRC's exclude leaves out exactly the 3 Day campaigns", () => {
  const kept = campaignKept({ campaignFilter: null, campaignExclude: "^\\s*3\\s*day\\b" });
  assert.deepEqual(names.filter((n) => !kept(n)), names.filter((n) => n.startsWith("3 Day")));
  assert.equal(kept("3 day - lowercase"), false);
  assert.equal(kept("Webinar recap of the 3 Day event"), true); // only a name that starts with it
  assert.equal(kept(null), true);
});

test("meta campaigns: filter and exclude together", () => {
  const kept = campaignKept({ campaignFilter: "TOF", campaignExclude: "^3 Day" });
  assert.deepEqual(names.filter(kept), ["TOF Legacy Winners", "TOF Thunder"]);
});

test("meta campaigns: a broken setting names itself", () => {
  assert.throws(() => campaignKept({ campaignFilter: null, campaignExclude: "(3 day" }), /META_CAMPAIGN_EXCLUDE is not a valid regular expression/);
});

test("meta campaigns: the rule key changes when either part does", () => {
  const a = ruleKey({ campaignFilter: null, campaignExclude: null });
  assert.notEqual(a, ruleKey({ campaignFilter: null, campaignExclude: "^3 Day" }));
  assert.notEqual(a, ruleKey({ campaignFilter: "x", campaignExclude: null }));
  assert.equal(a, ruleKey({ campaignFilter: null, campaignExclude: null }));
});

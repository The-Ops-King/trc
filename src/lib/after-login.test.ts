import assert from "node:assert/strict";
import { test } from "node:test";
import { afterLogin, loginPath } from "./after-login.ts";

test("signing in returns to the /v2 page someone asked for, filters included", () => {
  assert.equal(afterLogin("/v2"), "/v2");
  assert.equal(afterLogin("/v2?view=sales&from=2026-12-01"), "/v2?view=sales&from=2026-12-01");
  assert.equal(loginPath("/v2?view=sales"), "/login?next=%2Fv2%3Fview%3Dsales");
  assert.equal(loginPath("/v2", "1"), "/login?error=1&next=%2Fv2");
});

test("anything else goes where it always did", () => {
  for (const n of [undefined, null, "", "/", "/sales", "/v2x", "/v2/../sales", "//evil.example", "/v2//evil.example", "https://evil.example/v2", "/\\evil.example", "/v2?a=\\b", "/v2?a b", ["/v2"]]) assert.equal(afterLogin(n), "/", String(n));
  assert.equal(loginPath("/sales"), "/login");
  assert.equal(loginPath(undefined, "1"), "/login?error=1");
  assert.equal(loginPath(null, "config"), "/login?error=config");
});

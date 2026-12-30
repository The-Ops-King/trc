# Your 24-Hour Borrower Conversation Plan: AI generation + output page (TEST)

A small Vercel app (plain Node serverless functions, no database; dependencies: `@anthropic-ai/sdk`, `@vercel/functions`) for TRC's AI lead magnet. Since 2026-12-30 it follows the Dec 30 build guide ("AI Lead Magnet Complete Build Guide - TRC.md", Drive 1yuZCk3g148VSaGLPeFGHnZKpUHdGa_oH): webinar attendees who didn't buy LEAP answer 10 questions, Claude writes a deliberately incomplete 24-hour plan, a private page shows it with a LEAP checkout button, and a second Claude call writes a setter brief and 3 follow-up emails. It replaced the earlier no-show "11-5 Pipeline Builder" version (git history up to 30ad0eb).

The prompts in `lib/prompt.js` were written from the build guide, because its companion prompt file wasn't available. If that file arrives, it replaces them.

Handoff, prompt testing and field keys: `docs/`.

## How it works

1. The magnet form fills the 10 answer fields: `pb_loans_last_month`, `pb_deal_sources`, `pb_not_right_now_response`, `pb_follow_up_process`, `pb_outreach_last_30_days`, `pb_visibility`, `pb_realtor_gut_check`, `pb_biggest_slowdown`, `pb_what_they_tried`, `pb_last_check_in`.
2. The "PB 1 - Delivery" workflow calls `POST /api/generate` (custom webhook action, header `x-webhook-secret`, body `{ "contactId": "..." }`). The app checks the contact is in `GHL_LOCATION_ID`, clears every output field (plan, links, brief, emails), and answers `202` at once.
3. In the background it first checks that every answer field and every field it will write exists in GHL (GHL ignores writes to unknown keys and reads them as blank) and that at least 3 of the 10 answers are filled; if not, it stops with a logged error and writes nothing. Then it sends today's date, the first name and the answers (Q1-Q10) to Claude with `SYSTEM_PROMPT` (version `SYSTEM_PROMPT_VERSION`). `parseOutput` in `lib/generate.js` checks the plan: the 5 headers in order; Section 2 is 2-3 numbered lines, each with a category from Tiffany's WHO list and a trigger from her WHAT list; Section 3 is one lead-in line and one quoted opening line and nothing else; Section 4 is exactly `Tomorrow:` / `Day 3:` / `Day 5:`; Section 5 has text; a `PRIMARY GAP:` line names one of follow-up, visibility, realtor-dependency, lead-gen; no markdown, URL, money or income talk, guarantee, discount, deadline or time-of-day. Length limits (Section 1 70 words, Section 2 lines 30, opening line 25, Section 4 lines 15, Section 5 60, 420 in total) are soft. The fixed line after the opening line and the closing LEAP line of Section 5 are always put back by the code. A failed check, a missed limit or a failed call gets one retry; Claude must finish within 240 s of the request. If no attempt passes the checks, nothing is written and the GHL wait times out to its alert branch. Otherwise, in one write:
   - `pb_ai_output`: the plan (no URL in it);
   - `pb_primary_gap`: the gap Section 1 names;
   - `pb_seat_link`: `<PUBLIC_BASE_URL>/go/<token>`, the tracked LEAP checkout link (the key is left over from the no-show version);
   - `pb_view_link`: `<PUBLIC_BASE_URL>/r/<token>`, which is what the workflow waits on.
4. It then starts `POST /api/followups` for the same contact as its own request (its own 300 s). That reads the answers and the saved plan, asks Claude (`FOLLOWUP_PROMPT`, JSON schema output) for a 5-line setter brief (Who / Volume / Gap / Likely objection / Opening angle), an objection category (price, timing, diy, implementation, unclear) and 3 emails (subject + plain-text body, sent days 2, 4 and 7 after the plan is opened), checks them, and writes `pb_setter_brief`, `pb_objection`, `pb_email_{1,2,3}_subject`, `pb_email_{1,2,3}_body` in one write. If it can't be started or fails twice, nothing is written and the contact gets the tag `pb-followups-failed` (a later success removes it). GHL can also call `/api/followups` directly to redo one contact.
5. `GET /r/<token>` checks the signature and renders the plan as five sections with a "Join LEAP →" button to `/go/<token>`. While the plan is still being written the page says so and refreshes itself every 15 s. Tags: `magnet-viewed`, and `magnet-returned` on a later visit; sets `pb_first_viewed_at` once. `magnet-consumed` (starts the 3 follow-up emails) comes from the page itself: once a plan has been on screen 4 seconds it sends a beacon to `POST /api/seen?token=...`, so link scanners that fetch but don't run the page can't set it. After 20 refreshes (5 minutes) with no plan the page stops refreshing and says the plan will come by email. Clarity, when `CLARITY_ID` is set, is told to mask the page text. An older no-show output still shows as plain text with the same button.
6. `GET /go/<token>` checks the signature, adds `magnet-cta-clicked`, and 302-redirects to `CHECKOUT_URL`.

Tokens are `<contactId>.<16-char HMAC>` (older long tokens still verify). Both depend on `LINK_SECRET`.

`POST /api/mint` (same auth, body `{ "contactId": "..." }`) still mints a link on its own, for re-sending a link without regenerating.

## Environment variables

Set these in Vercel > Project > Settings > Environment Variables (Production). None are in the code.

| Name | Required | What it is |
|---|---|---|
| `GHL_TOKEN` | yes | GHL Private Integration token for the sub-account. Scopes: `contacts.readonly`, `contacts.write`, `locations/customFields.readonly`. |
| `GHL_LOCATION_ID` | yes | The sub-account (location) id. Contacts from any other location get the 404 page. |
| `LINK_SECRET` | yes | Long random string used to sign links (e.g. `openssl rand -base64 48`). Changing it breaks all existing links. |
| `WEBHOOK_SECRET` | yes | Long random string the GHL webhook sends in the `x-webhook-secret` header. |
| `CHECKOUT_URL` | yes | LEAP checkout page, the plan's only CTA (must start with `https://`). |
| `REGISTER_URL` | no | No longer used (the no-show version's masterclass page). |
| `PUBLIC_BASE_URL` | yes | Base URL of this app as leads see it: `https://my.tiffanyrosecoaching.com` (CNAME `my` → `cname.vercel-dns.com` in GoDaddy). `/api/generate` also uses it to start `/api/followups`. |
| `CLARITY_ID` | no | Microsoft Clarity project id. The Clarity script is only added to the output page when this is set. |
| `WRITE_BACK` | no | Set to `true` to have `/api/mint` write the link into `pb_view_link` itself. |
| `ANTHROPIC_API_KEY` | yes | Claude API key used by `/api/generate` and `/api/followups`. Tyler's key during testing; swap this one variable when the company takes over billing. Mark it Sensitive. |
| `PB_MODEL` | no | Claude model id. Default `claude-opus-5-5`. |
| `PB_EFFORT` | no | `low`, `medium`, `high`, `xhigh` or `max`. Default `medium`. |

After changing env vars, redeploy (Deployments > ... > Redeploy) so the functions pick them up.

GHL custom fields used (contact model): the 10 answer fields above, plus `pb_ai_output`, `pb_primary_gap`, `pb_view_link`, `pb_seat_link`, `pb_setter_brief`, `pb_objection`, `pb_email_{1,2,3}_subject`, `pb_email_{1,2,3}_body` and `pb_first_viewed_at`. The app reads field values by key; because GHL's "get contact" response lists custom fields by id only, it looks up the key-to-id map from the location's custom field list (cached for 10 minutes).

## Calling /api/generate from GHL (PB 1 - Delivery)

After "Add tag magnet-submitted":

1. **Custom Webhook**: `POST <PUBLIC_BASE_URL>/api/generate`, headers `x-webhook-secret` = `WEBHOOK_SECRET` and `Content-Type: application/json`, raw body `{ "contactId": "{{contact.id}}" }`. Expect `202 {"status":"started"}`.
2. **Wait** until `PB View Link` is not empty, with a timeout (10 minutes). Generation takes about 30-130 s (longer when the retry runs).
3. **If/Else** `PB View Link` is not empty: yes -> delivery email (B1), SMS (B2), set `PB Delivered At`, tag `magnet-delivered`. No -> internal notification to Tyler, no prospect message.

Test without GHL:

```
curl -X POST "$PUBLIC_BASE_URL/api/generate" \
  -H "x-webhook-secret: $WEBHOOK_SECRET" -H "Content-Type: application/json" \
  -d '{"contactId":"<a test contact id>"}'
```

then read the contact's `pb_ai_output` / `pb_view_link` in GHL (or the function logs: `generate: ok ...` / `generate: FAILED ...`).

## Calling /api/mint from GHL

PB 1 doesn't use this: `/api/generate` writes the link itself. `/api/mint` is kept for minting a link for a contact whose `pb_ai_output` was written some other way. To use it, add a **Custom Webhook** action after `pb_ai_output` is saved:

- Method: `POST`
- URL: `<PUBLIC_BASE_URL>/api/mint`
- Headers: `x-webhook-secret` = the `WEBHOOK_SECRET` value; `Content-Type` = `application/json`
- Body (raw JSON): `{ "contactId": "{{contact.id}}" }`

Response: `{ "url": "https://.../r/<token>", "writeBack": "ok" | "failed" | "skipped" }`.

- **WRITE_BACK=true**: the app saves the url into `pb_view_link`. Add a short wait (or an "if `pb_view_link` is not empty" check) before the email/SMS step, then use `{{contact.pb_view_link}}` in the message.
- **WRITE_BACK off**: use the Custom Webhook action's response mapping to save the response field `url` into the contact field `pb_view_link` (Update Contact Field action using the webhook response value), then send `{{contact.pb_view_link}}`.

Test it with any HTTP client:

```
curl -X POST "$PUBLIC_BASE_URL/api/mint" \
  -H "x-webhook-secret: $WEBHOOK_SECRET" -H "Content-Type: application/json" \
  -d '{"contactId":"<a test contact id>"}'
```

(curl requests to `/r/<token>` don't fire tags, so link scanners can't mark a contact as viewed. Open the link in a phone browser to test tagging.)

## Deployment protection

Checked 2026-12-08: the test project's production URL is public (the app itself answers `/api/mint` with 401/405 and bad tokens with its own 404). Preview deployments still need a Vercel login. Keep it that way on the TRC-owned project: production public, previews protected, or a custom domain.

## Local checks

```
npm test        # token sign/verify, tamper rejection, handler tests with GHL mocked
npm run check   # loads all functions
```

No install step; Node 22+ only.

## Move to a TRC-owned Vercel

1. On the TRC Vercel account, create a new project (upload this folder with `vercel deploy` from this directory, or import it from a repo). Framework preset: Other. No build command.
2. Set the same env vars there. Use the new project's production URL for `PUBLIC_BASE_URL`.
   - **A new `LINK_SECRET` means every link already sent stops working** (and links point at the old domain anyway). Plan the cutover: either keep the old test project running until old links have aged out (e.g. 2 to 4 weeks), or reuse the same `LINK_SECRET` on the new project and re-mint `pb_view_link` for recent contacts so their links point to the new domain.
   - Generate a new `WEBHOOK_SECRET` for the new project.
3. Redeploy the new project so the env vars take effect, then test `/api/mint` with a test contact and open the link on a phone.
4. In the GHL workflow, update the Custom Webhook URL to `<new PUBLIC_BASE_URL>/api/mint` and the `x-webhook-secret` header to the new value.
5. Once old links are no longer needed, delete the test project (`trc-pipeline-builder-test`) on the old account (Project > Settings > Delete Project).

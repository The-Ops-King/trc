# The 11-5 Pipeline Builder: AI generation + output page (TEST)

A small Vercel app (plain Node serverless functions, no database; dependencies: `@anthropic-ai/sdk`, `@vercel/functions`) that writes each contact's 11-5 Pipeline Builder output with Claude, shows it on a private page with a webinar CTA, and tags the contact in GoHighLevel when they view the page and click the CTA.

Handoff, prompt testing and field keys: `docs/`.

## How it works

1. The Step 2 form fills the 7 answer fields (`pb_loans_closed_last_3_months`, `pb_business_source`, `pb_database_size`, `pb_marketing_frustration`, `pb_what_they_tried`, `pb_market`, `pb_90_day_goal`).
2. The "PB 1 - Delivery" workflow calls `POST /api/generate` (custom webhook action). The app checks the contact is in `GHL_LOCATION_ID`, clears `pb_ai_output`, `pb_sphere_segment`, `pb_view_link` and `pb_seat_link`, and answers `202` at once.
3. In the background (Vercel `waitUntil`, up to 300 s) it sends the answers, labeled Q1-Q7, to Claude with the system prompt in `lib/prompt.js` (version in `SYSTEM_PROMPT_VERSION`; v2.1 is `docs/prompt-testing.md` section 5, later changes are in section 7). It checks the shape (4 section headers in order, exactly 5 scripts, each exactly `Script N` / `WHO:` / `WHY:` / one quoted line, nothing else in Section 2, Section 3 exactly 5 numbered lines, no markdown, a `SPHERE SEGMENT:` line, under 650 words) and the prompt's length limits (575 words total, Section 1 65, WHO 10, WHY 15, script 55, Section 3 lines 15). Section 4 is always replaced with the fixed call-to-action text. A wrong shape, a missed limit or a failed call (timeout, overload) gets one retry. Claude calls must finish within 260 s of the request arriving (each call capped at 120 s, no SDK retries), and the retry only starts if 60 s or more is left; that leaves room for the final GHL write inside Vercel's 300 s limit. GHL calls retry timeouts, 429s and 5xx (twice in the background job, once where someone is waiting: the webhook's answer and the page load); tagging on `/r/` and `/go/` runs after the response, so it never slows a page or a click. The first attempt that passes everything is sent; otherwise the attempt with a good shape and the fewest missed limits is sent; if no attempt has a good shape, nothing is written and the GHL wait times out to the alert branch. Then, in one write, it saves:
   - `pb_ai_output`: the output with the SPHERE SEGMENT line removed. It holds no URL: Section 4 ends "Save your seat with the link below." and the email and page show the seat link as linked words or a button;
   - `pb_seat_link`: `<PUBLIC_BASE_URL>/go/<token>`, the tracked masterclass link (fires `magnet-cta-clicked`) for the email's "Save my seat" link;
   - `pb_sphere_segment`: the SPHERE SEGMENT value (for M3);
   - `pb_view_link`: `<PUBLIC_BASE_URL>/r/<token>`.

   Tokens (since 2026-12-15) are `<contactId>.<16-char HMAC>`, about 37 characters, so a link fits cleanly in a text. Older long tokens (`base64(JSON).<HMAC>`) still verify, so links already sent keep working. Both depend on `LINK_SECRET`.
   If Claude fails or the output fails the checks twice, nothing is written. `pb_view_link` stays empty and the workflow's wait step times out to its alert branch, so a broken output never reaches a prospect.
4. The workflow waits until `pb_view_link` is not empty, then sends the delivery email and SMS with `{{contact.pb_ai_output}}`, `{{contact.pb_view_link}}` and `{{contact.pb_seat_link}}` (the email links both as words, never as bare URLs).
5. `GET /r/<token>` checks the signature, loads the contact from GHL (and checks it belongs to `GHL_LOCATION_ID`), and renders:
   - the first name and the `pb_ai_output` text (HTML-escaped, line breaks kept, any line starting with `SPHERE SEGMENT:` removed, `[webinar link]` or the stored `/go/` URL turned into a "Save my seat" link);
   - the completion block: "These 5 scripts are step one." with the "Save My Seat for the Next Live Training →" button to `/go/<token>`.
   - Tags: adds `magnet-viewed`; if the contact already had `magnet-viewed`, also adds `magnet-returned`. If `pb_first_viewed_at` is empty it is set to the current ISO time. Tagging errors are logged and never break the page.
6. `GET /go/<token>` checks the signature, adds `magnet-cta-clicked`, and 302-redirects to `REGISTER_URL`.

`POST /api/mint` (same auth, body `{ "contactId": "..." }`) still mints a link on its own, for re-sending a link without regenerating.

## Environment variables

Set these in Vercel > Project > Settings > Environment Variables (Production). None are in the code.

| Name | Required | What it is |
|---|---|---|
| `GHL_TOKEN` | yes | GHL Private Integration token for the sub-account. Scopes: `contacts.readonly`, `contacts.write`, `locations/customFields.readonly`. |
| `GHL_LOCATION_ID` | yes | The sub-account (location) id. Contacts from any other location get the 404 page. |
| `LINK_SECRET` | yes | Long random string used to sign links (e.g. `openssl rand -base64 48`). Changing it breaks all existing links. |
| `WEBHOOK_SECRET` | yes | Long random string the GHL webhook sends in the `x-webhook-secret` header. |
| `REGISTER_URL` | yes | Webinar registration page (must start with `https://`). |
| `PUBLIC_BASE_URL` | yes | Base URL of this app as leads see it: `https://go.tiffanyrosecoaching.com` (CNAME `go` → `cname.vercel-dns.com` in GoDaddy). |
| `CLARITY_ID` | no | Microsoft Clarity project id. The Clarity script is only added to the output page when this is set. |
| `WRITE_BACK` | no | Set to `true` to have `/api/mint` write the link into `pb_view_link` itself. |
| `ANTHROPIC_API_KEY` | yes | Claude API key used by `/api/generate`. Tyler's key during testing; swap this one variable when the company takes over billing. Mark it Sensitive. |
| `PB_MODEL` | no | Claude model id. Default `claude-opus-5-5`. |
| `PB_EFFORT` | no | `low`, `medium`, `high`, `xhigh` or `max`. Default `medium`. |

After changing env vars, redeploy (Deployments > ... > Redeploy) so the functions pick them up.

GHL custom fields used (contact model): the 7 answer fields (`pb_loans_closed_last_3_months`, `pb_business_source`, `pb_database_size`, `pb_marketing_frustration`, `pb_what_they_tried`, `pb_market`, `pb_90_day_goal`), plus `pb_ai_output`, `pb_sphere_segment`, `pb_view_link`, `pb_seat_link` and `pb_first_viewed_at`. The app reads field values by key; because GHL's "get contact" response lists custom fields by id only, it looks up the key-to-id map from the location's custom field list (cached for 10 minutes).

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

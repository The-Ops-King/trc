# TRC AI Lead Magnet ("The 11-5 Pipeline Builder"): Handoff

> **Status 2026-12-08:** this is the original handoff. The GHL AI step it describes was replaced by the Vercel app's `/api/generate` (Claude on the API, prompt in `lib/prompt.js`); PB 1 calls it with a Custom Webhook. See `README.md` for the current setup and `prompt-testing.md` section 7 for the prompt versions after v2.1.

Read this first. It is the full context for a fresh Claude Code session that never saw the original thread. Written 2026-12-08 (UTC). No secret values appear anywhere in this bundle, only env var names.

## What this is

A lead magnet for Tiffany Rose Coaching (TRC), a mortgage loan officer coach. Webinar no-shows (and warm non-registrants) answer 7 questions about their business. An AI step writes 5 personalized video-text scripts plus a "who to text first" list. The output is delivered by email + SMS with a private link to a hosted output page, and that page bridges them back to Tiffany's live masterclass.

- Spec owner: Jay (TRC's marketing). Spec: Google Doc "AI Lead Magnet Build Spec - Tiffany Rose.md" (Drive file id `1AfOldUDEbGEaZGOLmREYzkNlBYUiIvzd`). Email/SMS copy: Drive file id `1loqHRtIt7WW-F8iK59FVvLd9N5_jPQ5G`.
- Builder: Tyler (sales ops contractor, paid on conversion lift at TRC).
- Build SOP (Claude Doc): https://claude.ai/artifact/DxcagXkfiMPAE5UY18S3qd
- Build plan (Claude Doc): https://claude.ai/artifact/6MZMAhBc9xL5U4UF7JJ9Wp

## Ground rules that still apply

- Everything in GHL is a DRAFT. Do not publish the funnel or any workflow, and do not send anything to any contact (test sends included) without Tyler's explicit yes.
- Do not change existing TRC workflows or the live no-show nurture.
- GHL's AI workflow action has not been enabled or run. Check availability/billing read-only before using it; enabling it is Tyler's call.
- Vercel: the current project is on Tyler's personal Vercel as a TEST only. No custom domain, nothing linked from a live page, ask before anything that costs money. Env vars only, nothing hardcoded.
- Secrets are set by Tyler. Never print, commit or paste them.
- `tiffanyrosecoaching.com` is live TRC production. Don't touch its pages.

## Where everything lives

### GHL (TRC sub-account)
- Location id: `uIbhnKYVOLg9JOk0MyyD` (Tiffany Rose Coaching LLC). Business time zone America/Los_Angeles.
- Note: GHL links open under whichever sub-account the browser is logged into. If it lands on Beauty Moguls (PMU), switch to TRC.

**Tags (6):** `magnet-started`, `magnet-submitted`, `magnet-delivered`, `magnet-viewed`, `magnet-returned`, `magnet-cta-clicked`.

**Contact fields (12, folder "AI Lead Magnet - Pipeline Builder (DRAFT)"):** keys in `source/field-keys.md`. The output page uses `pb_ai_output`, `pb_view_link`, `pb_first_viewed_at`.

**Forms (folder id `E5HvIACYjUaArrIhvCO3`):**
| Form | Id | Notes |
|---|---|---|
| Pipeline Builder Step 1 - Contact (DRAFT) | `TRtYrCzs5E649pOB8L8o` | First name, mobile, email, 2 consent checkboxes (draft wording, needs approval), privacy/terms links to TRC's real pages |
| Pipeline Builder Step 2 - Questions (DRAFT) | `SkkSljrweV6vSYOG29mT` | Email + the 7 qualifying questions in spec order |

Why two steps: GHL has no reliable "form started" trigger, so Step 1 submit = `magnet-started` and Step 2 submit = `magnet-submitted`. This deviates from the spec's single 10-question form, so flag it to Jay.

**Funnel "AI Lead Magnet - Pipeline Builder (DRAFT)":** id `3nasRhB8SXg1UZPyN1vI`. Not published, no domain.
| Step | Path | Page id | Preview |
|---|---|---|---|
| Pipeline Builder | /pipeline-builder | `gMlLk731cqcIJBinjEfr` | https://sites.leadconnectorhq.com/preview/gMlLk731cqcIJBinjEfr |
| Questions | /pipeline-builder-questions | `mLtS7sV22SPE3GBKQSva` | https://sites.leadconnectorhq.com/preview/mLtS7sV22SPE3GBKQSva |
| Complete | /pipeline-builder-complete | `rkPjZ5Ziwg8cOydenBt3` | https://sites.leadconnectorhq.com/preview/rkPjZ5Ziwg8cOydenBt3 |

Previews are public, and submitting their forms creates REAL contacts in TRC. Both page form elements use Redirect action "Go to Next step". Page 2 and 3 copy is marked `[DRAFT COPY]`. The page 1 video element has no file yet (Tiffany's 60-second video isn't filmed).

**Workflows (folder `00fd33d2-704a-46fc-86de-afc6897df472`), all Draft, copy loaded word for word from Jay's copy doc:**
| Workflow | Id | Trigger -> steps |
|---|---|---|
| PB 1 - Delivery | `52903bc9-5ff1-4eea-8a0f-ad2ebaf2b331` | Step 2 form submitted -> tag magnet-submitted -> B1 email -> B2 SMS -> tag magnet-delivered. AI step + mint webhook NOT built yet (they go between the tag and B1). |
| PB 2 - Started, not finished | (in folder) | Step 1 form submitted -> tag magnet-started -> wait 1 day -> M1 email -> wait 4h -> M1 SMS -> goal magnet-submitted |
| PB 3 - Delivered, not viewed | `40f51973-ca23-4003-889f-b2f3c2567af7` | tag magnet-delivered -> wait 24h -> M3 email -> wait 4h -> M3 SMS -> goal magnet-viewed |
| PB 4 - Viewed follow-up | `3c2bf3d0-bd71-40af-9626-3aa58a90b1ac` | tag magnet-viewed -> M4, S3, M5, S4, M6 with waits -> goal magnet-cta-clicked |
| PB 5 - CTA clicked bridge | `3978ccc9-4654-41de-99fd-ac62754be191` | tag magnet-cta-clicked -> wait 24h -> M7 -> wait 11 days -> M8 |
| PB 6 - Never started nurture | `19472bde-afe7-4051-9e86-0b26a587f769` | NO trigger on purpose (enrol from the no-show path on Day 8): A1, S1, A2, S2, A3 with waits -> goal magnet-started |

Bracketed placeholders like `[DATE]`, `[link]` and `[Register ->]` are still literal in the copy. Fill them at go-live. Webinar date labels exist as custom values `trc_new_date1_label` / `trc_new_date2_label`.

**Test contact:** "PB Test", id `dkNPVD6Vt8CaJku2JFBh`. It has no email or phone, DND on and tag `pb-test`. `pb_ai_output` is filled with a sample output (Output C v2.1 from `prompt-testing.md`). Delete it with all other test contacts before launch.

### Output page (this repo's `output-page/`, deployed on Vercel)
- Vercel project `trc-pipeline-builder-test`, id `prj_A3LDCwZBBORcgwW98HNGzQqv1UIF`, team `team_GwC7YHCoXKfIOpKKQyL15RFu` (Tyler's account). Production URL: https://trc-pipeline-builder-test.vercel.app
- The current deployment was uploaded directly (no git link). Redeploy with the Vercel CLI from `output-page/` (`vercel link` to that project, then `vercel --prod`).
- Deployment Protection: Standard (preview deployments need a Vercel login, production is public).
- Routes: `POST /api/mint` (called by GHL, header `x-webhook-secret`), `/r/<token>` (the person's page; tags `magnet-viewed`, plus `magnet-returned` on a revisit within 7 days), `/go/<token>` (webinar CTA; tags `magnet-cta-clicked` and redirects to `REGISTER_URL`). The root URL is a 404 on purpose.
- Env vars set (names only): `GHL_TOKEN`, `LINK_SECRET`, `WEBHOOK_SECRET` (all Sensitive, set by Tyler), plus `GHL_LOCATION_ID`, `PUBLIC_BASE_URL`, `WRITE_BACK=true`, `REGISTER_URL`. `CLARITY_ID` isn't set yet.
- Full details, webhook setup and the "move to a TRC-owned Vercel" steps are in `output-page/README.md`. Tests: `cd output-page && npm test` (Node 22, no dependencies).

### Other files in this bundle
- `prompt-testing.md`: system prompt test on 6 sample answer sets. v2 passed 1 of 6. The revised **v2.1** prompt (section 5) passed both hard cases, and v2.1 is the prompt to paste into the GHL AI step.
- `source/README.md`: workflow plan summary and the copy source. `source/field-keys.md`: field keys and merge-tag mapping.

## Decisions made
- Two-step form instead of one 10-question form (see above).
- The output is hosted on a small app with signed links, not raw contact ids in URLs, so nobody can read someone else's scripts.
- The Step 1 consent block is stricter than TRC's live webinar form. That form has one bare "YES! Send me REMINDERS via SMS" checkbox with no disclosure and no privacy link. We kept the stricter version for Tiffany and Jay to approve, and did not change the live form.
- Privacy/terms links point to https://tiffanyrosecoaching.com/privacy-policy-1 and https://tiffanyrosecoaching.com/term-of-services.
- PB 6 has no trigger. It gets enrolled from the existing no-show path on Day 8 (Tyler's call).

## Open items (in rough order)
1. **Link mint test:** call `/api/mint` for PB Test (`dkNPVD6Vt8CaJku2JFBh`) with the `WEBHOOK_SECRET` header (curl in `output-page/README.md`), open the returned `/r/...` link, and confirm `writeBack: ok` and that the page renders. Tyler supplies the secret, so keep it in an env var and never echo it.
2. **Clarity:** Tyler is creating the project on the team account (name "Tiffany Rose Coaching", URL tiffanyrosecoaching.com). With the Project ID: set `CLARITY_ID` in Vercel and redeploy, and add the Clarity tracking code to the funnel's head tracking code in GHL.
3. **Form redirect test:** submit page 1 -> 2 -> 3 once with an obvious test name to confirm "Go to Next step" works on the preview, then delete that contact.
4. **PB 1 AI step + mint webhook:** add the AI action (prompt v2.1 from `prompt-testing.md`) saving to `pb_ai_output`, then a Custom Webhook to `/api/mint` (setup in `output-page/README.md`), before B1. Check AI action availability and billing first. Enabling it is Tyler's call.
5. **Consent approval:** Tiffany and Jay approve the Step 1 consent wording. Also flag the live webinar form's missing SMS disclosure. A2P 10DLC status wasn't visible in the sub-account and needs agency-level confirmation.
6. **Spec deviations to confirm with Jay:** two-step form, and the subhead saying "10 quick questions" while the form has 3 contact fields + 7 questions.
7. **Copy placeholders:** fill `[DATE]`, `[link]` and the like across PB 1 to PB 6. Replace the `[DRAFT COPY]` text on pages 2 and 3. Add Tiffany's video when it's filmed.
8. **Security:** a non-expiring Meta access token belonging to Jay showed up in plain text in the source material. Recommend Jay rotates it. Never copy it anywhere.
9. **Move to a TRC-owned Vercel** before launch (steps in `output-page/README.md`, including how to handle `LINK_SECRET` so old links keep working).
10. **Purge test contacts** (PB Test, plus any from preview submissions) before launch.
11. **Go-live:** follow the 12-item checklist in the Build SOP. Publishing, enrollment and the first sends all need Tyler's explicit yes.

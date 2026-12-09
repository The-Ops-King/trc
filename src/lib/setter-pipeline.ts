// James's setter pipeline and script versions (2026-12-08 ask, Tyler 2026-12-09: "finish the thing ... with the segments and the auto
// moving"). Pure: setter.ts reads GHL and writes, this decides. Nothing here is set by hand: a lead's card follows what GHL's calls,
// texts, calendars and Sales Calls already say.
//
// Pipeline "TRC – Setter Outreach": Contacted > Responded > Booked > Showed > Won / Lost. One card per person (GHL allows one per
// contact per pipeline). A card appears once someone on the team has called or texted the lead inside a segment window, and follows
// the person's latest window from then on.
//
// Script versions: each segment's current script is a GHL custom value ("Setter Script - No-show" = v1). When a lead's window opens
// the contact is tagged script-<segment>-<version> with the version current then, and keeps it: the report compares versions by the
// leads who were worked on each. James changes a script by changing the custom value; leads already tagged keep the version they had.

import { touches, SEGMENT_LABEL, isLostOutcome, type Ctx, type Episode, type Segment } from "./setter-core.ts";

export const PIPELINE_ID = "boQ3Zb49SeWYk7PbZ0ms";
export type Stage = "contacted" | "responded" | "booked" | "showed" | "won" | "lost";
export const STAGES: ReadonlyArray<Stage> = ["contacted", "responded", "booked", "showed", "won", "lost"];
export const STAGE_ID: Record<Stage, string> = {
  contacted: "05b6e7bb-865d-4717-b92e-94c1c54792c6",
  responded: "c204976e-7f08-4d2d-8f81-22e6628b65fa",
  booked: "6a7adb9d-6af1-476c-a1d4-1c807c6d696a",
  showed: "43d50383-b44c-4162-ab35-4baf0a0485a6",
  won: "b493af5c-58c1-4179-830f-44188be7ef38",
  lost: "b651274c-d563-4020-9aac-37085c41fa68",
};
export const STAGE_LABEL: Record<Stage, string> = {
  contacted: "Contacted", responded: "Responded", booked: "Booked", showed: "Showed", won: "Won", lost: "Lost",
};
/** Sales Call dispositions that end the deal. */
const LOST_DISPOSITIONS = new Set(["lost", "dq", "no_offer", "financing_denied"]);

export type CardStatus = "open" | "won" | "lost";
export type Card = {
  contactId: string; stage: Stage; status: CardStatus; value: number;
  segment: Segment; sessionAt: Date;
  /** Why it is in that stage, for the dry run. */
  why: string;
};

const DAY = 86_400_000;
const laDay = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }).format(d);

/** The card's name in GHL: the person, their segment and session. */
export const cardName = (name: string, c: Pick<Card, "segment" | "sessionAt">) => `${name} · ${SEGMENT_LABEL[c.segment]} (${laDay(c.sessionAt)})`;

/**
 * Where each person's card should be. Only people the team has touched inside a window get one. A card never moves back down: its
 * open stage is the furthest any of the person's windows reached (a pre-webinar lead who texted back stays Responded through an
 * unanswered no-show call; someone who showed for a call stays Showed when they register again). What ends it is the latest window:
 *   won        a sale credited to one of their windows (setter-core creditSales)
 *   lost       in the latest window: a Sales Call disposition of lost / DQ / no offer / financing denied; or a STOP after the team's
 *              first touch; or Last Outcome Not Interested / Financial DQ / Do Not Call with no booking; or a post-webinar window over
 *              with no booking, or with a booked call that didn't happen. A later window the team works reopens the card.
 *   showed     a booked call happened (any window)
 *   booked     a call booked inside a window that hasn't failed to happen (any window)
 *   responded  a text back or a connected call after the team's first touch (any window)
 *   contacted  the team called or texted them
 * A pre-webinar window that ends at the session is not a loss: the person moves into a post-webinar window (or showed up).
 */
export function desiredCards(eps: ReadonlyArray<Episode>, ctx: Ctx): Map<string, Card> {
  const byContact = new Map<string, Episode[]>();
  for (const e of eps) {
    if (!e.contactId) continue;
    const l = byContact.get(e.contactId) ?? [];
    l.push(e);
    byContact.set(e.contactId, l);
  }
  const RANK: Record<"contacted" | "responded" | "booked" | "showed", number> = { contacted: 0, responded: 1, booked: 2, showed: 3 };
  const WHY = { contacted: "called or texted", responded: "replied or connected", booked: "call booked in a window", showed: "booked call happened" };
  const out = new Map<string, Card>();
  for (const [contactId, list] of byContact) {
    list.sort((a, b) => +a.enteredAt - +b.enteredAt);
    const worked = list.map((e) => ({ e, t: touches(e, ctx.messages, ctx.team) }));
    if (!worked.some((w) => w.t.firstTouch)) continue;
    const sales = list.flatMap((e) => [...(ctx.credited.get(e) ?? [])]);
    const latest = worked[worked.length - 1]!;
    const e = latest.e;
    const base = { contactId, segment: e.segment, sessionAt: e.sessionAt };
    if (sales.length) {
      const revenue = sales.reduce((a, s) => a + s.revenue, 0);
      out.set(contactId, { ...base, stage: "won", status: "won", value: revenue, why: `sale credited (${sales.length})` });
      continue;
    }
    // the latest window decides whether the card is closed; while nobody has worked it yet, the last worked window still does (a
    // lost card isn't reopened by a new registration until the team works that window)
    const lastWorked = [...worked].reverse().find((w) => w.t.firstTouch)!;
    // Last Outcome is one field on the contact: it speaks for the most recent window the team worked (Daniel sets it on each call)
    const lostWhy = (w: (typeof worked)[number]): string | null => {
      const b = w.e.booking ?? null;
      const over = ctx.now >= w.e.endsAt;
      const post = w.e.segment !== "pre_webinar";
      if (b?.disposition && LOST_DISPOSITIONS.has(b.disposition)) return `Sales Call: ${b.disposition}`;
      if (b?.showed === true) return null;
      if (b) return b.showed === false && post && over ? "booked call didn't happen and the window is over" : null;
      const ft = w.t.firstTouch;
      if (ft && ctx.messages.some((m) => m.contactId === contactId && m.optOut && m.at >= ft && m.at < w.e.endsAt)) return "texted STOP";
      if (w === lastWorked && isLostOutcome(ctx.fields.get(contactId)?.lastOutcome ?? null)) return `Last Outcome: ${ctx.fields.get(contactId)?.lastOutcome}`;
      if (post && over) return `day ${Math.round((+w.e.endsAt - +w.e.enteredAt) / DAY)} passed with no booking`;
      return null;
    };
    const why = lostWhy(latest) ?? (latest.t.firstTouch ? null : lostWhy(lastWorked));
    if (why) { out.set(contactId, { ...base, stage: "lost", status: "lost", value: 0, why }); continue; }
    // open: the furthest stage any window reached. Showed counts from any window; Booked only for the latest window's call (lost
    // above once it didn't happen and the window is over); an earlier window's booking that didn't happen counts as Responded
    let best: keyof typeof RANK = "contacted";
    for (const w of worked) {
      const wb = w.e.booking ?? null;
      const s: keyof typeof RANK = wb?.showed === true ? "showed"
        : wb && w === latest ? "booked"
        : wb || (w.t.firstTouch && (w.t.replied || w.t.connected)) ? "responded" : "contacted";
      if (RANK[s] > RANK[best]) best = s;
    }
    out.set(contactId, { ...base, stage: best, status: "open", value: 0, why: WHY[best] });
  }
  return out;
}

export type CurrentCard = { id: string; contactId: string; stageId: string; status: string; value: number; name: string };
export type CardWrite = { contactId: string; card: Card; name: string; current: CurrentCard | null };

/** The writes that bring GHL's cards to the desired ones. A card nobody wants any more is left as it is (never deleted). */
export function cardWrites(want: ReadonlyMap<string, Card>, have: ReadonlyArray<CurrentCard>, names: ReadonlyMap<string, string>): CardWrite[] {
  const cur = new Map(have.map((c) => [c.contactId, c]));
  const out: CardWrite[] = [];
  for (const [contactId, card] of want) {
    const c = cur.get(contactId) ?? null;
    const name = cardName(names.get(contactId) ?? "Lead", card);
    if (c && c.stageId === STAGE_ID[card.stage] && c.status === card.status && Math.round(c.value) === Math.round(card.value) && c.name === name) continue;
    out.push({ contactId, card, name, current: c });
  }
  return out;
}

// ---- script versions ----

/** The GHL custom value that holds each segment's current script version. */
export const SCRIPT_VALUE: Record<Segment, string> = {
  pre_webinar: "Setter Script - Pre-webinar", no_show: "Setter Script - No-show", attended_no_book: "Setter Script - Attended",
};
const SCRIPT_PREFIX: Record<Segment, string> = { pre_webinar: "script-pre-webinar-", no_show: "script-no-show-", attended_no_book: "script-attended-" };
/** A version as a tag can carry it: "V2 (Dec 15)" → "v2-dec-15". */
export const versionSlug = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export const scriptTag = (seg: Segment, version: string) => SCRIPT_PREFIX[seg] + versionSlug(version);

/** Every version a contact was tagged with for a segment, oldest first (v1 < v2 < v10). */
export function scriptVersionsOf(tags: ReadonlyArray<string> | undefined, seg: Segment): string[] {
  const vs = (tags ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.startsWith(SCRIPT_PREFIX[seg])).map((t) => t.slice(SCRIPT_PREFIX[seg].length));
  return [...new Set(vs)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/**
 * The script version each of one person's windows in a segment was worked with. A tag goes on when a window opens (scriptTagsToAdd),
 * only when the person doesn't already carry the version current then, so the tags hold the distinct versions in order: the last K
 * windows take them oldest first, and an earlier window since tracking began takes the oldest. Windows that opened before tracking
 * began (SETTER_SCRIPTS_FROM) have none ("").
 */
export function windowVersions(windows: ReadonlyArray<Pick<Episode, "enteredAt">>, tags: ReadonlyArray<string> | undefined, seg: Segment, trackedFrom: Date | null): string[] {
  const vs = scriptVersionsOf(tags, seg);
  const order = windows.map((w, i) => ({ i, at: +w.enteredAt })).sort((a, b) => a.at - b.at);
  const out = windows.map(() => "");
  if (!vs.length || !trackedFrom) return out;
  const tracked = order.filter((w) => w.at >= +trackedFrom);
  const k = Math.min(vs.length, tracked.length), skip = tracked.length - k;
  tracked.forEach((w, j) => { out[w.i] = j < skip ? vs[0]! : vs[vs.length - k + (j - skip)]!; });
  return out;
}

/** The current versions from GHL's custom values (by name); a segment whose value is missing or blank has none. */
export function currentScripts(values: ReadonlyArray<{ name: string; value: string }>): Partial<Record<Segment, string>> {
  const out: Partial<Record<Segment, string>> = {};
  for (const [seg, name] of Object.entries(SCRIPT_VALUE) as [Segment, string][]) {
    const v = values.find((x) => x.name.trim().toLowerCase() === name.toLowerCase())?.value.trim();
    if (v && versionSlug(v)) out[seg] = v;
  }
  return out;
}

/** How long after a window opens its script tag may still go on: tags record the version current when the window opened. */
export const SCRIPT_TAG_GRACE_MS = 48 * 3_600_000;

/**
 * Script tags to add: a window that opened in the last 48 hours, for a lead still in it, puts the segment's current version on the
 * contact unless they already carry that version. Older windows are never tagged late (they'd get a version they weren't worked with).
 */
export function scriptTagsToAdd(windows: ReadonlyArray<{ contactId: string; segment: Segment; enteredAt: Date }>,
  tagsOf: (contactId: string) => ReadonlyArray<string> | undefined, current: Partial<Record<Segment, string>>, now: Date): Array<{ contactId: string; tag: string }> {
  const out: Array<{ contactId: string; tag: string }> = [];
  const seen = new Set<string>();
  for (const w of windows) {
    const v = current[w.segment];
    if (!v || +now - +w.enteredAt > SCRIPT_TAG_GRACE_MS || +w.enteredAt > +now) continue;
    const tag = scriptTag(w.segment, v);
    if (seen.has(w.contactId + tag) || scriptVersionsOf(tagsOf(w.contactId), w.segment).includes(versionSlug(v))) continue;
    seen.add(w.contactId + tag);
    out.push({ contactId: w.contactId, tag });
  }
  return out;
}

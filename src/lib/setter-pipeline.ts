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
 * Where each person's card should be. Only people the team has touched inside a window get one. The card follows the person's latest
 * window (a no-show who registers again moves back to the stage the new window has reached):
 *   won        a sale credited to one of their windows (setter-core creditSales)
 *   lost       a Sales Call disposition of lost / DQ / no offer / financing denied; or a STOP after the team's first touch; or Last
 *              Outcome Not Interested / Financial DQ / Do Not Call with no booking; or a post-webinar window over with no booking, or
 *              with a booked call that didn't happen
 *   showed     the booked call happened
 *   booked     a call booked inside the window
 *   responded  a text back or a connected call after the team's first touch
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
  const out = new Map<string, Card>();
  for (const [contactId, list] of byContact) {
    list.sort((a, b) => +a.enteredAt - +b.enteredAt);
    const worked = list.map((e) => ({ e, t: touches(e, ctx.messages, ctx.team) }));
    const firstWorked = worked.findIndex((w) => w.t.firstTouch);
    if (firstWorked < 0) continue;
    const sales = list.flatMap((e) => [...(ctx.credited.get(e) ?? [])]);
    const latest = worked[worked.length - 1]!;
    const e = latest.e, t = latest.t;
    const base = { contactId, segment: e.segment, sessionAt: e.sessionAt };
    if (sales.length) {
      const revenue = sales.reduce((a, s) => a + s.revenue, 0);
      out.set(contactId, { ...base, stage: "won", status: "won", value: revenue, why: `sale credited (${sales.length})` });
      continue;
    }
    const b = e.booking ?? null;
    const outcome = ctx.fields.get(contactId)?.lastOutcome ?? null;
    const over = ctx.now >= e.endsAt;
    const post = e.segment !== "pre_webinar";
    const optedOut = !!t.firstTouch && ctx.messages.some((m) => m.contactId === contactId && m.optOut && m.at >= t.firstTouch! && m.at < e.endsAt);
    const lost = (why: string) => out.set(contactId, { ...base, stage: "lost", status: "lost", value: 0, why });
    if (b?.disposition && LOST_DISPOSITIONS.has(b.disposition)) { lost(`Sales Call: ${b.disposition}`); continue; }
    if (b?.showed === true) { out.set(contactId, { ...base, stage: "showed", status: "open", value: 0, why: "booked call happened" }); continue; }
    if (b) {
      if (b.showed === false && post && over) { lost("booked call didn't happen and the window is over"); continue; }
      out.set(contactId, { ...base, stage: "booked", status: "open", value: 0, why: "call booked in the window" });
      continue;
    }
    if (optedOut) { lost("texted STOP"); continue; }
    if (isLostOutcome(outcome)) { lost(`Last Outcome: ${outcome}`); continue; }
    if (post && over) { lost(`day ${Math.round((+e.endsAt - +e.enteredAt) / DAY)} passed with no booking`); continue; }
    // this window not touched yet: the card stays where the person's touched windows left it
    const reached = t.firstTouch ? t : worked.slice(0, -1).reverse().find((w) => w.t.firstTouch)!.t;
    const responded = reached.replied || reached.connected;
    out.set(contactId, { ...base, stage: responded ? "responded" : "contacted", status: "open", value: 0, why: responded ? "replied or connected" : "called or texted" });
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

/** The version a contact was tagged with for a segment (the first by name when, by hand, there are several); null when untagged. */
export function scriptVersionOf(tags: ReadonlyArray<string> | undefined, seg: Segment): string | null {
  const v = (tags ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.startsWith(SCRIPT_PREFIX[seg])).sort()[0];
  return v ? v.slice(SCRIPT_PREFIX[seg].length) : null;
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

/** Script tags to add: each open lead (the ones carrying a segment tag) without a version for that segment gets the current one. */
export function scriptTagsToAdd(open: ReadonlyMap<string, ReadonlySet<string>>, segOfTag: ReadonlyMap<string, Segment>,
  tagsOf: (contactId: string) => ReadonlyArray<string> | undefined, current: Partial<Record<Segment, string>>): Array<{ contactId: string; tag: string }> {
  const out: Array<{ contactId: string; tag: string }> = [];
  for (const [contactId, tags] of open) {
    for (const tag of tags) {
      const seg = segOfTag.get(tag);
      if (!seg || !current[seg] || scriptVersionOf(tagsOf(contactId), seg)) continue;
      out.push({ contactId, tag: scriptTag(seg, current[seg]!) });
    }
  }
  return out;
}

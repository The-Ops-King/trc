// What the sales tracker tab reads from the database. The rules are in sales-tracker.ts.
import "server-only";
import { db, serial } from "./db";
import { lastDataSyncAt } from "./sync-health";
import { EXTRA_TEAM_EMAILS, SALES_TRACKER } from "./config";
import { rosterIn } from "./roster";
import { closerOf } from "./roster-core";
import { isTestOrTeam } from "./people";
import { classify, markEventCalls, markSecondCloses, markClientCalls, bookingRows, bookingsWithoutRecord, trackerPayments, packageFromProducts, isProspect, HELD_MINUTES, zoomWithoutRecord, type ZoomSeen, type Appt, type Basis, type Person, type SalesCallRow, type ShowSource, type WhopPayment } from "./sales-tracker";

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Through serial (db.ts), like the webinar page: it shares the one connection with every other request on this server. */
/** `closers`: whose calls, by closer key (the page's toggle); null = every closer on the roster (roster.ts). */
export function loadSalesTracker(o: { now: Date; closers: ReadonlyArray<string> | null; basis: Basis; shows: ShowSource; bookings: boolean; dayStart: (d: Date) => Date }) {
  return serial(() => loadSalesTrackerNow(o));
}

async function loadSalesTrackerNow(o: { now: Date; closers: ReadonlyArray<string> | null; basis: Basis; shows: ShowSource; bookings: boolean; dayStart: (d: Date) => Date }) {
  const sql = db();
  // the closers are whoever the Sales Calls name (roster-core.ts), not a list in code
  const roster = await rosterIn(sql);
  const closers = o.closers === null ? roster.map((c) => c.key) : o.closers.filter((k) => roster.some((c) => c.key === k));
  if (!closers.length) throw new Error(`no closer on the roster in ${JSON.stringify(o.closers)}`);
  // the welcome call calendars, every closer's, as GHL names them (calendar-kind.ts), read by the sync into trc.calendars
  const calendars = await sql<Array<{ id: string; name: string }>>`select id, name from trc.calendars where kind = 'onboarding' order by name`;
  const calendarIds = calendars.map((k) => k.id);
  if (!calendarIds.length) throw new Error("no welcome call calendars in trc.calendars (the sync reads them from GHL)");
  // One query at a time on the one connection (db.ts): queries sent together on it make the pooler stop answering (2026-11-20:
  // this page sent six at once and hung the whole dashboard).
  const rawRows = await sql<Array<Omit<SalesCallRow, "cash_collected" | "contract_value" | "duration_min" | "next_step_date"> & { cash_collected: string | null; contract_value: string | null; duration_min: string | null; next_step_date: string | null }>>`
      select id, external_id, appointment_id, contact_id, slot_at, closer, outcome, disposition, objection, call_type, package, pitched,
             cash_collected, contract_value, payment_terms, recording_url, duration_min, to_char(next_step_date, 'YYYY-MM-DD') as next_step_date,
             created_at, updated_at
      from trc.sales_calls`;
  const apptRows = await sql<Array<Appt & { booked_at: Date | null }>>`
      select a.id, a.contact_id, a.calendar_id, a.start_at, a.host_user_id, a.appointment_status, a.booked_at from trc.appointments a
      where a.calendar_id in ${sql(calendarIds)} or a.id in (select appointment_id from trc.sales_calls)`;
  const contactRows = await sql<Array<{ contact_id: string; full_name: string | null; email: string | null }>>`
      select g.contact_id, g.full_name, g.email from trc.ghl_contacts g where g.contact_id in (select contact_id from trc.sales_calls where contact_id is not null)
         or g.contact_id in (select contact_id from trc.appointments where calendar_id in ${sql(calendarIds)} and contact_id is not null)`;
  const team = await sql<{ email: string }[]>`select email from trc.team`;
  const sync = await sql<Array<{ finished_at: Date | null; detail: Record<string, { ok: boolean; error?: string; detail?: Record<string, unknown> }> | null }>>`
      select finished_at, detail from trc.sync_runs where finished_at is not null and trigger not in ('payments', 'recount') order by id desc limit 1`;
  const lastOk = [{ at: await lastDataSyncAt(sql) }];
  const hostOf = new Map(apptRows.map((a) => [a.id, a.host_user_id]));
  // a record with no closer counts under the closer who hosts its booking, and says so (closer_from_booking)
  // how each person paid, by the processors on their GHL Payment records (paidThroughShopPay)
  const procRows = await sql<Array<{ contact_id: string; processors: string[] }>>`
      select contact_id, array_agg(distinct processor) as processors from trc.ghl_payments
      where contact_id is not null and processor is not null and not excluded and contact_id in (select contact_id from trc.sales_calls where contact_id is not null)
      group by contact_id`;
  const processorsOf = new Map(procRows.map((p) => [p.contact_id, p.processors]));
  // Every closer's rows, not only the toggle's: whether a call is a follow-up and whether a close repeats a sale already closed depend
  // on the person's calls with ANY closer (James 12/18: Stacy Skaggs closed by Daniel on Dec 1 counted as a new close in Tiffany's
  // view, and Daniel's prospects Tiffany took showed there as first calls). The toggle filters only after that is decided.
  const allKeys = roster.map((c) => c.key);
  const allRows: SalesCallRow[] = rawRows.flatMap((r) => {
    const who = closerOf(r.closer, hostOf.get(r.appointment_id) ?? null, roster);
    if (!who.key || !allKeys.includes(who.key)) return [];
    return [{ ...r, closer: who.key, closer_inferred: who.inferred, ...(r.contact_id && processorsOf.has(r.contact_id) ? { processors: processorsOf.get(r.contact_id)! } : {}), cash_collected: num(r.cash_collected), contract_value: num(r.contract_value), duration_min: num(r.duration_min) }];
  });
  const rows = allRows.filter((r) => closers.includes(r.closer!));
  const people = new Map<string, Person>(contactRows.map((c) => [c.contact_id, { contact_id: c.contact_id, name: c.full_name, email: c.email }]));
  const teamSet = new Set([...team.map((t) => t.email), ...EXTRA_TEAM_EMAILS]);
  // Test and team bookings are never prospects, the same rule as the rest of the dashboard.
  const prospects = allRows.filter((r) => { const p = r.contact_id ? people.get(r.contact_id) : null; return !p || !isTestOrTeam(p.email, p.name, teamSet); });
  const appts = new Map(apptRows.map((a) => [a.id, a]));
  const apptIds: string[] = apptRows.map((a) => a.id);
  // every Zoom meeting seen for these bookings, with whether a prospect was in it (the team and note-taker bots are not)
  const zoomRows = await sql<Array<{ appointment_id: string; start_at: Date; who: Array<{ name: string | null; email: string | null; minutes: number | string | null }> | null }>>`
    select zi.appointment_id, zi.start_at, json_agg(json_build_object('name', za.name, 'email', za.email, 'minutes', za.minutes)) filter (where za.person_key is not null) as who
    from trc.zoom_instances zi left join trc.zoom_attendees za on za.instance_uuid = zi.uuid
    where zi.kind = 'onboarding' and zi.appointment_id in ${sql(apptIds.length ? apptIds : [""])}
    group by zi.uuid, zi.appointment_id, zi.start_at`;
  // a prospect there 5 minutes or more: the call happened; only the team or a bot: nobody came; a prospect there briefly (joined to
  // rebook, Anthony Monreal on Nov 20): Zoom says nothing either way, so the meeting is left out
  const zoomSeen: ZoomSeen[] = zoomRows.flatMap((z) => {
    const prospects = (z.who ?? []).filter((w) => isProspect(w, (e, n) => isTestOrTeam(e, n, teamSet)));
    const held = prospects.some((w) => Number(w.minutes ?? 0) >= HELD_MINUTES);
    return !held && prospects.length ? [] : [{ appointment_id: z.appointment_id, start_at: z.start_at, prospect: held }];
  });
  // "Bookings with no Sales Call: count": the closer's bookings the engine never made a Sales Call for, as calls (flagged)
  const hostIdsFor = roster.filter((c) => closers.includes(c.key) && c.ghlUserId);
  const hostIdsAll = roster.filter((c) => c.ghlUserId);
  const extra = o.bookings ? hostIdsAll.flatMap((h) => bookingRows(apptRows, allRows, { calendars: calendarIds, hostIds: [h.ghlUserId!], closer: h.key }))
    .filter((r) => { const p = r.contact_id ? people.get(r.contact_id) : null; return !p || !isTestOrTeam(p.email, p.name, teamSet); }) : [];
  const everyCall = classify([...prospects, ...extra], appts, people, { now: o.now, closers: allKeys, calendars: calendarIds, basis: o.basis, shows: o.shows, zoomSeen });
  // one sale is closed on one call (Tyler 12/17): a person's succeeded payments, to tell a second close of one sale from a second sale
  const paidRows = await sql<Array<{ contact_id: string; occurred_at: Date }>>`
      select contact_id, occurred_at from trc.ghl_payments
      where contact_id is not null and occurred_at is not null and status = 'succeeded' and not excluded and contact_id in (select contact_id from trc.sales_calls where contact_id is not null)`;
  const paidAt = new Map<string, Date[]>();
  for (const p of paidRows) paidAt.set(p.contact_id, [...(paidAt.get(p.contact_id) ?? []), new Date(p.occurred_at)]);
  markSecondCloses(everyCall, paidAt);
  markClientCalls(everyCall);
  const calls = everyCall.filter((c) => closers.includes(c.closer!));
  // 3-day event calls: the person bought an event ticket before booking (config.ts SALES_TRACKER.eventOrderSource)
  const ticketRows = await sql<Array<{ contact_id: string; paid_at: Date }>>`select contact_id, paid_at from trc.event_orders where contact_id is not null`;
  const tickets = new Map<string, Date[]>();
  for (const t of ticketRows) tickets.set(t.contact_id, [...(tickets.get(t.contact_id) ?? []), new Date(t.paid_at)]);
  const bookedOf = new Map(apptRows.map((a) => [a.id, a.booked_at]));
  markEventCalls(calls, (c) => bookedOf.get(c.appointment_id) ?? c.created_at ?? c.slot_at!, tickets, SALES_TRACKER.eventWindowDays);

  const emails = [...new Set(calls.flatMap((c) => (c.person?.email ? [c.person.email.toLowerCase()] : [])))];
  const contactIds = [...new Set(calls.flatMap((c) => (c.contact_id ? [c.contact_id] : [])))];
  // a Whop payment belongs to the contact the engine linked it to (its GHL Payment record), else to whoever has its email: a buyer
  // can pay Whop with an email their GHL contact doesn't have (Chris Ailes 12/11 read Whop $0 here)
  const payRows = emails.length || contactIds.length ? await sql<Array<{ id: string; email: string; contact_id: string | null; paid_at: Date; net_usd: string; product_title: string | null; method: string | null }>>`
    select p.id, lower(p.email) as email, l.contact_id, p.paid_at, p.net_usd, p.product_title, p.method
    from trc.paid_payments p
    left join lateral (select gp.contact_id from trc.ghl_payments gp where gp.transaction_id = p.id and gp.contact_id is not null limit 1) l on true
    where p.source = 'whop' and trc.is_high_ticket(p.product_group)
      and (lower(p.email) in ${sql(emails.length ? emails : [""])} or l.contact_id in ${sql(contactIds.length ? contactIds : [""])})` : [];
  const payments: WhopPayment[] = payRows.map((p) => ({ ...p, net_usd: Number(p.net_usd) }));
  const pays = trackerPayments(calls, payments, o.dayStart);
  // a close, deposit or pending with no package on its Sales Call takes the one its person's Whop products say, marked as from Whop
  const products = new Map<string, string[]>();
  for (const p of pays) if (p.product_title) products.set(p.contact_id, [...(products.get(p.contact_id) ?? []), p.product_title]);
  for (const c of calls) {
    if (c.package) { c.packageFrom = "sales_call"; continue; }
    if (!["closed_won", "deposit", "close_pending"].includes(c.disposition ?? "") || !c.contact_id) continue;
    const fromWhop = packageFromProducts(products.get(c.contact_id) ?? [], SALES_TRACKER.packageFromProduct);
    if (fromWhop) { c.package = fromWhop; c.packageFrom = "whop"; }
  }

  const hostIds = hostIdsFor.map((h) => h.ghlUserId!);
  const firstSlot = calls.reduce<Date | null>((m, c) => (!m || c.slot_at! < m ? c.slot_at : m), null);
  const missing = firstSlot ? bookingsWithoutRecord(apptRows, allRows, { now: o.now, calendars: calendarIds, hostIds, since: firstSlot }) : [];
  const zoomNoRecord = zoomWithoutRecord(zoomSeen, allRows, appts, { calendars: calendarIds, hostIds });
  const step = sync[0]?.detail?.ghl_sales_calls ?? null;
  return { calls, pays, missing, zoomNoRecord, people, step, lastOk: lastOk[0]?.at ?? null, recordCount: rows.length, roster, calendars };
}

import "server-only";
import { fetchJson, HttpError, qs } from "./http";
import { stillAt } from "./welcome-status-core";

const BASE = "https://services.leadconnectorhq.com";

export type GhlCreds = { token: string; locationId: string };

function headers(c: GhlCreds) {
  return { Authorization: `Bearer ${c.token}`, Version: "2021-07-28" };
}

export type FormSubmission = {
  id: string;
  formId: string;
  contactId?: string;
  name?: string;
  email?: string;
  createdAt: string;
  others?: Record<string, unknown> & {
    eventData?: { url_params?: Record<string, string> };
  };
};

export async function listFormSubmissions(c: GhlCreds, formId: string, startAt: string, endAt: string, page: number) {
  return fetchJson<{ submissions: FormSubmission[]; meta: { total: number; nextPage: number | null } }>(
    `${BASE}/forms/submissions?${qs({ locationId: c.locationId, formId, startAt, endAt, limit: 100, page })}`,
    { headers: headers(c) },
  );
}

export type CalendarEvent = {
  id: string;
  calendarId: string;
  contactId?: string;
  assignedUserId?: string;
  startTime: string;
  dateAdded?: string;
  appointmentStatus?: string;
  address?: string;
  deleted?: boolean;
  appointmentMeta?: { defaultFormDetails?: { email?: string } };
};

export async function listCalendarEvents(c: GhlCreds, calendarId: string, startMs: number, endMs: number) {
  const r = await fetchJson<{ events: CalendarEvent[] }>(
    `${BASE}/calendars/events?${qs({ locationId: c.locationId, calendarId, startTime: startMs, endTime: endMs })}`,
    { headers: headers(c) },
  );
  // an answer without the list is a failed read, never "no bookings"
  if (!Array.isArray(r.events)) throw new Error("GHL answered without a list of bookings");
  return r.events;
}

/** Does GHL still have this booking? Asked for by its id, so a list that came back short can't make a booking look deleted. */
export async function hasAppointment(c: GhlCreds, id: string): Promise<boolean> {
  type A = { id?: string; deleted?: boolean };
  try {
    const r = await fetchJson<{ appointment?: A; event?: A }>(`${BASE}/calendars/events/appointments/${encodeURIComponent(id)}`, { headers: headers(c) });
    const a = r.appointment ?? r.event;
    if (!a?.id) throw new Error(`GHL answered without the booking ${id}`);
    return !a.deleted;
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || (err.status === 400 && /not found|does ?n.t exist|deleted/i.test(err.body)))) return false;
    throw err;
  }
}

export type GhlContact = { id: string; name: string | null; email: string | null; phone: string | null; tags: string[] };

/** One contact's name, email, phone and tags; null when GHL no longer has it (merged or deleted). */
export async function getContact(c: GhlCreds, contactId: string): Promise<GhlContact | null> {
  try {
    const r = await fetchJson<{ contact?: { id: string; contactName?: string | null; firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null; tags?: string[] } }>(
      `${BASE}/contacts/${encodeURIComponent(contactId)}`, { headers: headers(c) });
    const k = r.contact;
    if (!k) return null;
    const name = (k.contactName || [k.firstName, k.lastName].filter(Boolean).join(" ")).trim() || null;
    return { id: k.id, name, email: k.email?.trim() || null, phone: k.phone?.trim() || null, tags: k.tags ?? [] };
  } catch (err) {
    if (err instanceof HttpError && [400, 404, 422].includes(err.status)) return null;
    throw err;
  }
}

/** Every calendar in the location (id, name). */
export async function listCalendars(c: GhlCreds): Promise<Array<{ id: string; name: string }>> {
  const r = await fetchJson<{ calendars?: Array<{ id: string; name?: string }> }>(`${BASE}/calendars/?${qs({ locationId: c.locationId })}`, { headers: headers(c) });
  return (r.calendars ?? []).map((k) => ({ id: k.id, name: k.name ?? k.id }));
}

/** The location's users (the team), with their GHL user id (a call or text names the user who made it). */
export async function listUsers(c: GhlCreds): Promise<Array<{ id: string | null; email: string; name: string }>> {
  const r = await fetchJson<{ users?: Array<{ id?: string; email?: string; name?: string }> }>(`${BASE}/users/?${qs({ locationId: c.locationId })}`, { headers: headers(c) });
  return (r.users ?? []).filter((u) => u.email).map((u) => ({ id: u.id || null, email: u.email!.trim().toLowerCase(), name: u.name ?? "" }));
}

/** Contacts carrying a tag (GHL's contact search), each with its tags. */
export async function contactsWithTag(c: GhlCreds, tag: string): Promise<Array<{ id: string; tags: string[] }>> {
  const out: Array<{ id: string; tags: string[] }> = [];
  for (let page = 1; page <= 200; page++) {
    const r = await fetchJson<{ contacts?: Array<{ id: string; tags?: string[] }>; total?: number }>(`${BASE}/contacts/search`, {
      method: "POST", headers: { ...headers(c), "Content-Type": "application/json" },
      body: JSON.stringify({ locationId: c.locationId, page, pageLimit: 500, filters: [{ field: "tags", operator: "contains", value: tag }] }),
    });
    const batch = r.contacts ?? [];
    out.push(...batch.map((k) => ({ id: k.id, tags: k.tags ?? [] })));
    if (batch.length < 500) break;
  }
  return out;
}

export async function addTags(c: GhlCreds, contactId: string, tags: string[]) {
  await fetchJson(`${BASE}/contacts/${encodeURIComponent(contactId)}/tags`, {
    method: "POST", headers: { ...headers(c), "Content-Type": "application/json" }, body: JSON.stringify({ tags }) });
}

export async function removeTags(c: GhlCreds, contactId: string, tags: string[]) {
  await fetchJson(`${BASE}/contacts/${encodeURIComponent(contactId)}/tags`, {
    method: "DELETE", headers: { ...headers(c), "Content-Type": "application/json" }, body: JSON.stringify({ tags }) });
}

export async function listCustomValues(c: GhlCreds): Promise<Array<{ name: string; value: string }>> {
  const r = await fetchJson<{ customValues?: Array<{ name?: string; value?: string }> }>(
    `${BASE}/locations/${encodeURIComponent(c.locationId)}/customValues`, { headers: headers(c) });
  return (r.customValues ?? []).map((v) => ({ name: v.name ?? "", value: String(v.value ?? "") }));
}

export type ObjectRecord = { id: string; properties: Record<string, unknown>; createdAt?: string; updatedAt?: string; searchAfter?: unknown[] };

/**
 * Every record of a custom object (GHL's record search, paged with searchAfter). Needs the PIT scope objects/record.readonly.
 * Stops when a page comes back short; throws if GHL keeps returning pages past `max` records, so a loop never passes for data.
 */
export async function listObjectRecords(c: GhlCreds, schemaKey: string, max = 20_000): Promise<ObjectRecord[]> {
  const out: ObjectRecord[] = [];
  let searchAfter: unknown[] = [];
  const pageLimit = 100;
  for (;;) {
    const r = await fetchJson<{ records?: ObjectRecord[]; total?: number }>(`${BASE}/objects/${encodeURIComponent(schemaKey)}/records/search`, {
      method: "POST", headers: { ...headers(c), "Content-Type": "application/json" },
      body: JSON.stringify({ locationId: c.locationId, page: 1, pageLimit, query: "", searchAfter }),
    });
    const batch = r.records ?? [];
    out.push(...batch);
    if (batch.length < pageLimit) return out;
    const last = batch[batch.length - 1]!;
    if (!last.searchAfter?.length) throw new Error(`GHL record search for ${schemaKey} gave a full page with no searchAfter`);
    searchAfter = last.searchAfter;
    if (out.length > max) throw new Error(`GHL record search for ${schemaKey} passed ${max} records; stopped`);
  }
}

/**
 * Sets one appointment's status (showed / noshow). Read then write: a PUT that leaves a field out resets it (GHL resets
 * appointmentStatus to "confirmed" when it is omitted, and the engine re-sends every field for the same reason), so the current
 * record is read and every field it has is sent back with only the status changed. Returns the status GHL held before the write;
 * the caller refuses to overwrite anything but "confirmed". `startAt` is the call the status is about: a booking moved to another
 * time since the dashboard read it is left alone (`moved`), or the old call's no-show would land on the new one.
 */
export async function setAppointmentStatus(c: GhlCreds, id: string, status: "showed" | "noshow", startAt: Date, expect = "confirmed"): Promise<{ before: string | null; written: boolean; moved?: boolean }> {
  const h = { ...headers(c), Version: "2021-04-15" };
  const cur = await fetchJson<{ appointment?: Record<string, unknown>; event?: Record<string, unknown> }>(`${BASE}/calendars/events/appointments/${id}`, { headers: h });
  const a = (cur.appointment ?? cur.event ?? {}) as Record<string, unknown>;
  const before = typeof a.appointmentStatus === "string" ? a.appointmentStatus : null;
  // someone set it since the dashboard last read it: theirs stands
  if (before !== expect) return { before, written: false };
  // read from the calendar, the way the dashboard got the time: GHL's other reads give a start time with no zone
  const t = startAt.getTime();
  if (!stillAt(await listCalendarEvents(c, String(a.calendarId), t - 3_600_000, t + 3_600_000), id, startAt)) return { before, written: false, moved: true };
  const body = {
    calendarId: a.calendarId, startTime: a.startTime, endTime: a.endTime, title: a.title, assignedUserId: a.assignedUserId,
    ...(a.address ? { address: a.address } : {}),
    appointmentStatus: status, ignoreFreeSlotValidation: true,
  };
  await fetchJson(`${BASE}/calendars/events/appointments/${id}`, { method: "PUT", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify(body) }, 1);
  return { before, written: true };
}

/** Contacts whose name or email matches `query` (GHL's contact search, first page): for looking a person up by their exact name. */
export async function searchContacts(c: GhlCreds, query: string): Promise<Array<{ id: string; name: string; email: string | null }>> {
  const r = await fetchJson<{ contacts?: Array<{ id: string; firstName?: string | null; lastName?: string | null; contactName?: string | null; email?: string | null }> }>(`${BASE}/contacts/search`, {
    method: "POST", headers: { ...headers(c), "Content-Type": "application/json" },
    body: JSON.stringify({ locationId: c.locationId, page: 1, pageLimit: 50, query }),
  });
  return (r.contacts ?? []).map((k) => ({
    id: k.id,
    name: [k.firstName, k.lastName].filter(Boolean).join(" ") || k.contactName || "",
    email: k.email?.trim().toLowerCase() || null,
  }));
}

export type ExportedMessage = {
  id: string;
  contactId?: string;
  messageType?: string;          // TYPE_CALL | TYPE_SMS
  direction?: string;            // inbound | outbound
  source?: string;               // app | mobile | workflow | …
  userId?: string;
  status?: string;
  dateAdded: string;
  body?: string;                 // texts: read only to tell an opt-out ("STOP") from a reply; never stored
  meta?: { call?: { duration?: number; status?: string } };
};

/**
 * One page of the location's calls or texts (GHL's conversation export, oldest first), with the cursor for the next page. Needs the
 * PIT scope conversations/message.readonly. Message bodies are not kept.
 */
export async function exportMessages(c: GhlCreds, channel: "Call" | "SMS", startIso: string, endIso: string, cursor?: string) {
  return fetchJson<{ messages?: ExportedMessage[]; nextCursor?: string | null; total?: number }>(
    `${BASE}/conversations/messages/export?${qs({ locationId: c.locationId, channel, startDate: startIso, endDate: endIso, limit: 500, sortBy: "createdAt", sortOrder: "asc", ...(cursor ? { cursor } : {}) })}`,
    { headers: { ...headers(c), Version: "2021-04-15" } },
  );
}

export type SetterContact = {
  fields: Record<string, unknown>;
  name: string | null;
  /** DND on, or on for both calls and texts, no phone, or a tag saying the number is invalid: nobody can call or text them. */
  unreachable: boolean;
  tags: string[];
};

/** One contact's custom field values by field id and whether they can be called or texted; null when GHL no longer has the contact. */
export async function getContactFields(c: GhlCreds, contactId: string): Promise<SetterContact | null> {
  try {
    const r = await fetchJson<{ contact?: {
      phone?: string | null; dnd?: boolean; tags?: string[]; firstName?: string | null; lastName?: string | null; contactName?: string | null;
      dndSettings?: Record<string, { status?: string } | undefined>;
      customFields?: Array<{ id: string; value?: unknown }>;
    } }>(`${BASE}/contacts/${encodeURIComponent(contactId)}`, { headers: headers(c) });
    const k = r.contact;
    if (!k) return null;
    const blocked = (ch: string) => ["active", "permanent"].includes((k.dndSettings?.[ch]?.status ?? "").toLowerCase());
    return {
      fields: Object.fromEntries((k.customFields ?? []).map((f) => [f.id, f.value])),
      name: [k.firstName, k.lastName].filter((x) => x?.trim()).join(" ").trim() || k.contactName?.trim() || null,
      unreachable: k.dnd === true || (blocked("Call") && blocked("SMS")) || !k.phone?.trim(),
      tags: k.tags ?? [],
    };
  } catch (err) {
    if (err instanceof HttpError && [400, 404, 422].includes(err.status)) return null;
    throw err;
  }
}

/** Contacts whose email is exactly `email` (GHL's contact search), oldest first, with tags and custom field values. */
export async function contactsByEmail(c: GhlCreds, email: string): Promise<Array<{ id: string; email: string; tags: string[]; fields: Record<string, string> }>> {
  const r = await fetchJson<{ contacts?: Array<{ id: string; email?: string | null; tags?: string[]; dateAdded?: string; customFields?: Array<{ id: string; value?: unknown }> }> }>(`${BASE}/contacts/search`, {
    method: "POST", headers: { ...headers(c), "Content-Type": "application/json" },
    body: JSON.stringify({ locationId: c.locationId, page: 1, pageLimit: 20, filters: [{ field: "email", operator: "eq", value: email }] }),
  });
  const want = email.trim().toLowerCase();
  return (r.contacts ?? [])
    .filter((k) => (k.email ?? "").trim().toLowerCase() === want)
    .sort((a, b) => (a.dateAdded ?? "").localeCompare(b.dateAdded ?? ""))
    .map((k) => ({
      id: k.id, email: want, tags: k.tags ?? [],
      fields: Object.fromEntries((k.customFields ?? []).map((f) => [f.id, typeof f.value === "string" ? f.value : f.value == null ? "" : String(f.value)])),
    }));
}

/** Sets custom field values on a contact (only the fields named; the rest are left as they are). */
export async function setContactFields(c: GhlCreds, contactId: string, fields: Record<string, string>) {
  await fetchJson(`${BASE}/contacts/${encodeURIComponent(contactId)}`, {
    method: "PUT", headers: { ...headers(c), "Content-Type": "application/json" },
    body: JSON.stringify({ customFields: Object.entries(fields).map(([id, field_value]) => ({ id, field_value })) }),
  });
}

/** Creates a contact with tags and custom field values; returns its id. */
export async function createContact(c: GhlCreds, k: { email: string; firstName?: string | null; lastName?: string | null; name?: string | null; tags: string[]; fields: Record<string, string>; source: string }): Promise<string> {
  const r = await fetchJson<{ contact?: { id: string } }>(`${BASE}/contacts/`, {
    method: "POST", headers: { ...headers(c), "Content-Type": "application/json" },
    body: JSON.stringify({
      locationId: c.locationId, email: k.email, firstName: k.firstName ?? undefined, lastName: k.lastName ?? undefined,
      name: k.firstName || k.lastName ? undefined : k.name ?? undefined, tags: k.tags, source: k.source,
      customFields: Object.entries(k.fields).map(([id, field_value]) => ({ id, field_value })),
    }),
  });
  if (!r.contact?.id) throw new Error("GHL created no contact");
  return r.contact.id;
}

export type Opportunity = { id: string; contactId: string; stageId: string; status: string; value: number; name: string };

/** Every card in one pipeline (GHL's opportunity search, 100 a page). Needs opportunities.readonly. */
export async function pipelineOpportunities(c: GhlCreds, pipelineId: string): Promise<Opportunity[]> {
  const out: Opportunity[] = [];
  for (let page = 1; page <= 100; page++) {
    const r = await fetchJson<{ opportunities?: Array<{ id: string; contactId?: string; contact?: { id?: string }; pipelineStageId?: string; status?: string; monetaryValue?: number; name?: string }>; meta?: { total?: number } }>(
      `${BASE}/opportunities/search?${qs({ location_id: c.locationId, pipeline_id: pipelineId, status: "all", limit: 100, page })}`, { headers: headers(c) });
    const list = r.opportunities ?? [];
    for (const o of list) out.push({ id: o.id, contactId: o.contactId ?? o.contact?.id ?? "", stageId: o.pipelineStageId ?? "", status: o.status ?? "open", value: Number(o.monetaryValue ?? 0), name: o.name ?? "" });
    if (list.length < 100) return out;
  }
  throw new Error(`pipeline ${pipelineId}: more than 10,000 cards, stopped reading`);
}

/** Creates or moves the contact's one card in a pipeline (GHL's upsert: one card per contact per pipeline). Needs opportunities.write. */
export async function upsertOpportunity(c: GhlCreds, o: { pipelineId: string; contactId: string; stageId: string; status: string; value: number; name: string }) {
  await fetchJson(`${BASE}/opportunities/upsert`, {
    method: "POST", headers: { ...headers(c), "Content-Type": "application/json" },
    body: JSON.stringify({ locationId: c.locationId, pipelineId: o.pipelineId, contactId: o.contactId, pipelineStageId: o.stageId, status: o.status, monetaryValue: o.value, name: o.name }),
  });
}

export type GhlOrder = { id: string; contactId: string | null; email: string | null; sourceId: string | null; sourceName: string | null; amount: number; paymentStatus: string | null; createdAt: string };

/**
 * Every order in the location (GHL Payments > Orders: funnel checkouts, the 3-day event's tickets among them), newest first, paged
 * by offset. GHL ignores startAt for orders (the engine saw 2025 orders come back, D410), so the caller filters by createdAt.
 * Needs the PIT scope payments/orders.readonly.
 */
export async function listOrders(c: GhlCreds, max = 20_000): Promise<GhlOrder[]> {
  const out: GhlOrder[] = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const r = await fetchJson<{ data?: Array<Record<string, unknown>>; totalCount?: number }>(
      `${BASE}/payments/orders?${qs({ altId: c.locationId, altType: "location", limit, offset })}`, { headers: headers(c) });
    const batch = r.data ?? [];
    for (const o of batch) out.push({
      id: String(o._id), contactId: (o.contactId as string) ?? null, email: (o.contactEmail as string) ?? null,
      sourceId: (o.sourceId as string) ?? null, sourceName: (o.sourceName as string) ?? null, amount: Number(o.amount ?? 0),
      paymentStatus: (o.paymentStatus as string) ?? null, createdAt: String(o.createdAt),
    });
    if (batch.length < limit) return out;
    if (out.length > max) throw new Error(`GHL orders passed ${max}; stopped`);
  }
}

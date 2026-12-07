// Zoom joined / left events kept in GHL (2026-12-07, Tyler: "Just store it on GHL"): the dashboard has no database of its own, and
// the "Webhook only" Zoom app pushes each event once, so every event is kept as one record of a TRC custom object. One record per
// event, never edited: a webinar's burst of joins only ever creates records, so two events can never overwrite each other. Zoom
// retries and re-runs can make the same event twice; it is the same row once read (eventKey, and the store's unique index).
// Pure: the shape of the object and of a record. The calls are in zoom-ghl.ts.

export const ZOOM_OBJECT_KEY = "custom_objects.trc_zoom_event";

/** The object, made once by ensureZoomObject (zoom-ghl.ts). Fields are only ever added, never changed or deleted (a live object's
 *  list view breaks when a field is deleted). Every value is text: times keep their milliseconds as ISO strings. */
export const ZOOM_OBJECT = {
  key: ZOOM_OBJECT_KEY,
  labels: { singular: "TRC Zoom Event", plural: "TRC Zoom Events" },
  description: "Zoom joined / left events from the Zoom webhook, one per record, for the TRC dashboard. Written by the dashboard; do not edit.",
  primary: { key: "display_label", name: "Display Label" },
  fields: [
    { key: "event_key", name: "Event Key" },
    { key: "event", name: "Event" },
    { key: "zoom_type", name: "Zoom Type" },
    { key: "zoom_id", name: "Zoom ID" },
    { key: "instance_uuid", name: "Instance UUID" },
    { key: "topic", name: "Topic" },
    { key: "instance_start", name: "Instance Start" },
    { key: "participant_key", name: "Participant Key" },
    { key: "participant_email", name: "Participant Email" },
    { key: "participant_name", name: "Participant Name" },
    { key: "event_at", name: "Event At" },
    { key: "received_at", name: "Received At" },
  ],
} as const;

/** One stored event: the same columns as trc.zoom_events (migration 003), without its id. */
export type ZoomEventRow = {
  event: string;
  zoom_type: "meeting" | "webinar";
  zoom_id: string;
  instance_uuid: string;
  topic: string | null;
  instance_start: Date | null;
  participant_key: string;
  email: string | null;
  name: string | null;
  at: Date;
  received_at: Date;
};

const EVENTS = new Set(["webinar.participant_joined", "webinar.participant_left", "meeting.participant_joined", "meeting.participant_left"]);

/** What makes an event the same event: trc.zoom_events' unique index (event, instance_uuid, participant_key, at). */
export function eventKey(r: Pick<ZoomEventRow, "event" | "instance_uuid" | "participant_key" | "at">): string {
  return [r.event, r.instance_uuid, r.participant_key, r.at.toISOString()].join("|");
}

const iso = (d: Date | null) => (d ? d.toISOString() : "");

/** The record's properties for one event. An empty value is left out (GHL keeps no empty text). */
export function toProperties(r: ZoomEventRow): Record<string, string> {
  const who = r.name ?? r.email ?? r.participant_key;
  const props: Record<string, string> = {
    display_label: `${who} ${r.event.endsWith("joined") ? "joined" : "left"} ${r.topic ?? r.zoom_id} · ${r.at.toISOString()}`.slice(0, 250),
    event_key: eventKey(r),
    event: r.event,
    zoom_type: r.zoom_type,
    zoom_id: r.zoom_id,
    instance_uuid: r.instance_uuid,
    topic: r.topic ?? "",
    instance_start: iso(r.instance_start),
    participant_key: r.participant_key,
    participant_email: r.email ?? "",
    participant_name: r.name ?? "",
    event_at: r.at.toISOString(),
    received_at: r.received_at.toISOString(),
  };
  return Object.fromEntries(Object.entries(props).filter(([, v]) => v !== ""));
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : typeof v === "number" ? String(v) : null);
const date = (v: unknown): Date | null => {
  const s = text(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The event a record holds, or null when it is not a whole event (someone made a record by hand, say). `createdAt` stands in for
 *  received_at on a record that has none. */
export function fromRecord(rec: { properties?: Record<string, unknown>; createdAt?: string }): ZoomEventRow | null {
  const p = rec.properties ?? {};
  const event = text(p.event), zoomType = text(p.zoom_type), zoomId = text(p.zoom_id), uuid = text(p.instance_uuid), key = text(p.participant_key);
  const at = date(p.event_at), received = date(p.received_at) ?? date(rec.createdAt);
  if (!event || !EVENTS.has(event) || (zoomType !== "meeting" && zoomType !== "webinar") || !zoomId || !uuid || !key || !at || !received) return null;
  return {
    event, zoom_type: zoomType, zoom_id: zoomId, instance_uuid: uuid,
    topic: text(p.topic), instance_start: date(p.instance_start), participant_key: key,
    email: text(p.participant_email), name: text(p.participant_name), at, received_at: received,
  };
}

// Zoom's participant reports as the joined / left events the webhook used to push (sync.ts syncZoom keeps them in trc.zoom_events,
// and zoom-webhook.ts rebuilds attendance from them). Pure, for the tests.
import type { ZoomInstance, ZoomParticipant } from "./zoom-types.ts";

/** The meeting number in a Zoom link (zoom.us/j/123…, /w/, /my/). */
export function zoomMeetingId(url: string | null): string | null {
  const m = url?.match(/zoom\.us\/(?:j|w|my)\/(\d{9,12})/);
  return m?.[1] ?? null;
}

/** A participant report as joined / left events (zoom_events rows). A segment with no join or leave time gives only the one it has. */
export function reportEvents(inst: ZoomInstance, parts: ZoomParticipant[]) {
  return parts.flatMap((x) => {
    const email = x.user_email?.trim().toLowerCase() || null;
    const name = x.name?.trim() || null;
    const key = email ?? (name ? `name:${name.toLowerCase()}` : null);
    if (!key) return [];
    const base = { zoom_type: inst.type, zoom_id: inst.id, instance_uuid: inst.uuid, topic: inst.topic ?? null, instance_start: new Date(inst.start_time), participant_key: key, email, name };
    return [
      ...(x.join_time ? [{ ...base, event: `${inst.type}.participant_joined`, at: new Date(x.join_time) }] : []),
      ...(x.leave_time ? [{ ...base, event: `${inst.type}.participant_left`, at: new Date(x.leave_time) }] : []),
    ];
  });
}


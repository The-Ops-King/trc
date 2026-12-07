// Zoom API shapes, shared by zoom.ts (the client, server-only) and zoom-report.ts (pure).
export type ZoomInstance = { uuid: string; id: string; topic: string; start_time: string; type: "meeting" | "webinar" };
export type ZoomParticipant = { name?: string; user_email?: string; join_time?: string; leave_time?: string; duration?: number };

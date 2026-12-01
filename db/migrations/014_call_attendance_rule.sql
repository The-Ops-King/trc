-- 2026-12-01 (Tyler: "the welcome call show rate is showing 100%"). A welcome call counted as showed when anyone outside trc.team
-- joined its Zoom meeting. Tiffany joins Zoom as tiffrose1111@gmail.com, which is not her GHL user, and the hosts' Fathom note-takers
-- join every call, so every call a host opened was "showed" and a no-show could never be recorded. The rule is now call-attendance.ts
-- (the sales tracker's): the team (plus config.ts EXTRA_TEAM_EMAILS) and note-taker bots are not attendees, and a call showed when a
-- prospect stayed 5 minutes.
--
-- The rule each instance was last rebuilt under. 0 = before this change: every such instance is rebuilt by the next pass
-- (zoom-webhook.ts rebuildDirty, ATTENDANCE_RULE), so the attendance already stored follows the new rule without a manual step.
alter table trc.zoom_instances add column attendance_rule int not null default 0;

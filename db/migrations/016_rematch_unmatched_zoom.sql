-- 2026-12-02. A Zoom meeting now matches its booking within 3 hours of the booked time, not 1 (call-attendance.ts CALL_MATCH_MS, the
-- engine's D365 rule): Nick opened Luis Moreno's Dec 1 welcome call 61 minutes after the booked start and it was never seen. Forgetting
-- which instances were found unmatched puts every one of them back in trc.zoom_dirty, so the next rebuild (page load or hourly sync)
-- matches them under the new window. Instances that still match nothing are remembered again by that rebuild.
delete from trc.zoom_unmatched;

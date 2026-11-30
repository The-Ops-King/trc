-- 2026-11-30 (Tyler: "we don't really need that do we? just alert on the dash"): the sheet check no longer posts to Slack, so the
-- column that recorded what Slack had been told goes.
alter table trc.sheet_check_flags drop column if exists posted_at;

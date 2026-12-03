-- 2026-12-03 (Tyler, Jay, James): the prospect's own words from each closer call, for pre-call emails and videos. Two large-text
-- fields on the GHL TRC Sales Call: "Objection in their words" (objection_words) and "What they want most" (want_most). The engine's
-- Fathom call review fills them when they are empty; a closer can change either and theirs stands. Read only here, like the rest.
alter table trc.sales_calls add column if not exists objection_words text;
alter table trc.sales_calls add column if not exists want_most text;

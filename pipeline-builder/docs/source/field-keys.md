# PB contact field keys (read via API 2026-12-08)
PB AI Output	contact.pb_ai_output	(large text)
PB Sphere Segment	contact.pb_sphere_segment
PB What They Tried	contact.pb_what_they_tried
PB Marketing Frustration	contact.pb_marketing_frustration
PB Market	contact.pb_market
PB First Viewed At	contact.pb_first_viewed_at
PB 90 Day Goal	contact.pb_90_day_goal
PB Loans Closed Last 3 Months	contact.pb_loans_closed_last_3_months
PB View Link	contact.pb_view_link
PB Delivered At	contact.pb_delivered_at
PB Database Size	contact.pb_database_size
PB Business Source	contact.pb_business_source

Merge-tag mapping used in workflows: [First Name] -> {{contact.first_name}}; [AI OUTPUT ...] -> {{contact.pb_ai_output}};
[tracked link to output page] / [View my scripts ->] -> {{contact.pb_view_link}}; [segment] / [sphere segment ...] -> {{contact.pb_sphere_segment}}.
All other bracketed items ([DATE], [TIME], [link], [Register ->], [Save your seat here.], [Build My Pipeline ->], [Resume link]) left as written = placeholders.

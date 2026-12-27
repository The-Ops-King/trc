# TRC dashboard v2: what every number means

Page: `/v2`, beside the current dashboard, which is unchanged. Built December 27, 2026.
The page's own "What every number means" list comes from `src/lib/v2/definitions.ts`. A test fails if this file and that one differ.

This repo is public, so there are no names of customers and no real amounts here.

## Who it's for

| View | Who | Questions it answers |
| --- | --- | --- |
| Owner | Tiffany | What came in? Are they buying? Are ads paying off? Are people showing up? Where do calls fall through? Is the webinar filling up? |
| Marketing | The marketing team | What do the ads bring in? Does the page convert? Do they come to the webinar? Do they buy the $97? Do they book and buy? What does a sale cost? |
| Sales | James and the closers | Who needs a follow-up? Are calls showing up? What does each call turn into? What did we collect? Which calls got away? Any deposits to turn into sales? |
| Sales, Setter report | James | His weekly report by segment, with Jay's targets |

Everyone shares one password. A view changes what's shown, not what someone may open.

## Numbers

| Number | Meaning | Unit | Dated by | Source | Checked against |
| --- | --- | --- | --- | --- | --- |
| Cash collected | High-ticket payments that landed, deposits included, minus refunds. Before processor fees. A payment under $1,000 counts when its buyer has a closed Sales Call, and on Whop only if it's a deposit. $97 sales and event tickets aren't in it. A Whop refund comes off on the day it was paid when Whop doesn't say which day it was refunded. | Dollars | Day it was paid | Whop payments, and GHL Payment records for Shop Pay and Stripe: amount, paid date | Counted separately with SQL on the raw records, December to date and the last 30 days. Not checked against Whop, Shop Pay or Stripe directly |
| Closes | Sales closed, on any call including follow-ups. One sale filed on several calls is one close. A later close is a second sale only if a payment landed in between, or it's more than 30 days on. | Sales | Day of the call it closed on | GHL Sales Call: disposition = closed_won | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Close rate | Unique people who closed on any call, follow-ups included, divided by unique people who showed. | Prospects | Closes by close day, shows by call day | GHL Sales Call: disposition, outcome | Its two parts were each counted separately |
| Closes per booked call | Closes divided by every call on the calendar: showed, no-show, cancelled and not logged. It's always lower than close rate, because no-shows and cancellations are in it. | Calls | Day of the call | GHL Sales Call: disposition, outcome, scheduled_at | Its two parts were each counted separately |
| Calls on the calendar | Every call whose time has passed: showed, no-show, cancelled and not logged, follow-ups included. A call that was moved counts on its new day only. | Calls | Day of the call | GHL Sales Call: scheduled_at, outcome | Counted separately with SQL on the raw records, December to date and the last 30 days |
| Show rate | Unique prospects who showed, divided by those who showed or no-showed. The cancellations toggle adds people who cancelled and never rebooked. | Prospects | Day of the call | GHL Sales Call: outcome, scheduled_at | Its two parts were each counted separately |
| Prospects with a call | Unique prospects with a Leap Welcome Call or follow-up scheduled in these dates, whatever came of it. | Prospects | Day of the call | GHL Sales Call: scheduled_at | The six outcomes add up to prospects with a call, every range tested |
| Showed | Unique prospects who attended at least one call in these dates, by the outcome filed in GHL. When Zoom disagrees the call is listed under what needs checking and the count stays as filed. | Prospects | Day of the call | GHL Sales Call: outcome = showed | Counted separately with SQL on the raw records, December to date and the last 30 days |
| No-shows | Prospects who missed their call and didn't attend another one in these dates. | Prospects | Day of the call | GHL Sales Call: outcome = no_show | The six outcomes add up to prospects with a call, every range tested |
| Cancelled | Prospects whose calls in these dates were cancelled, with no other result. | Prospects | Day of the call | GHL Sales Call: outcome = cancelled | The six outcomes add up to prospects with a call, every range tested |
| Cancelled, never rebooked | Prospects who cancelled in these dates and have no later call. These are the ones the cancellations toggle adds to show rate. | Prospects | Day of the call | GHL Sales Call: outcome = cancelled, and no later call or booking | Not checked separately. Its list opens from the number |
| Rescheduled | Prospects whose call was moved and who have no other call in these dates. If no new call was ever booked, it's listed under what needs checking. | Prospects | Day of the original call | GHL Sales Call: outcome = rescheduled | The six outcomes add up to prospects with a call, every range tested |
| Not logged | Prospects whose call time has passed with no outcome filed. Never counted as a show or a no-show, even when a recording suggests it happened. | Prospects | Day of the call | GHL Sales Call: outcome is empty or still scheduled | The six outcomes add up to prospects with a call, every range tested |
| Upcoming | Prospects whose call hasn't happened yet. | Prospects | Day of the call | GHL Sales Call: scheduled_at | The six outcomes add up to prospects with a call, every range tested |
| Calls ahead | Every call still to come, follow-ups included. Always from now on, whatever dates are picked. | Calls | Today | GHL Sales Call: scheduled_at | Not checked separately. Its list opens from the number |
| Follow-up calls | Calls with someone who had already attended one, or marked as a follow-up, whatever the outcome. | Calls | Day of the call | GHL Sales Call: call_type = follow_up, or an earlier call that showed | Not checked separately. Its list opens from the number |
| Typical days to close | Median days from someone's first call to the call they closed on. | Days | Day of the call it closed on | GHL Sales Call: scheduled_at, disposition | Not checked separately. Its list opens from the number |
| Contract value | Contract value of sales closed in these dates. A plus sign means at least one sale has no value filed, so the real total is higher. | Dollars | Day of the call it closed on | GHL Sales Call: contract_value | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Deposits | Deposit payments. A deposit isn't a close unless the deposits toggle is on, and one that becomes a sale still counts once. One under $1,000 from someone with no closed Sales Call is listed under What needs checking instead. | Payments | Day it was paid | GHL Payment records: type = deposit, or a Whop product named Deposit | Not checked separately. Its list opens from the number |
| Deposit cash | Dollars from deposits. Already inside cash collected. | Dollars | Day it was paid | GHL Payment records: type = deposit, or a Whop product named Deposit | Not checked separately. Its list opens from the number |
| Pending payments | Payments started but not landed. Not in cash collected. | Dollars | Day it was started | GHL Payment records and Whop payments: status = pending | Not checked separately. Its list opens from the number |
| To follow up | People whose latest attended call ended in "follow up", who haven't bought and have no call booked. Always as of today, whatever dates are picked. | Prospects | Today | GHL Sales Call: disposition = follow_up. GHL calendar: bookings ahead | Not checked separately. Its list opens from the number |
| Registrants | Unique people who registered for a webinar in these dates and gave a name with an email or phone. Someone who registered twice counts once. | People | Day they registered | GHL webinar form submissions: created date, name, email, phone | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Registrants who booked | Of the people who registered in these dates, the share who have ever booked a call on any TRC calendar, cancelled ones included. | People | Day they registered | GHL webinar form submissions matched to GHL appointments | Its two parts were each counted separately |
| Registrants who bought | Of the people who registered in these dates, the share who have paid for high ticket since. | People | Day they registered | GHL webinar form submissions matched to high-ticket payments | Not checked separately. Its list opens from the number |
| Registrants with a call booked | People who registered in these dates and have ever booked a call on any TRC calendar, cancelled ones included. | People | Day they registered | GHL webinar form submissions matched to GHL appointments | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Registrants who showed on a call | People who registered in these dates and have attended a call since. | People | Day they registered | GHL webinar form submissions matched to Sales Calls | Not checked separately. Its list opens from the number |
| Registrants with a purchase | People who registered in these dates and have paid for high ticket since. | People | Day they registered | GHL webinar form submissions matched to high-ticket payments | Not checked separately. Its list opens from the number |
| Cash from these registrants | Everything paid for high ticket since registering, by the people who registered in these dates. | Dollars | Day they registered | GHL webinar form submissions matched to high-ticket payments | Not checked separately. Its list opens from the number |
| Ad spend | What Meta charged for the webinar ads in these dates. Ads for the 3-day event are left out. | Dollars | Day it was spent | Meta Ads, by campaign and day: spend | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Return on ad spend | Cash collected without 3-day event buyers' cash, divided by ad spend. Their ads aren't in the spend, so their cash isn't in the return. | Ratio | Cash by day paid, spend by day spent | Whop payments, and GHL Payment records for Shop Pay and Stripe; Meta Ads, by campaign and day | Its two parts were each counted separately |
| Cash counted against ads | Cash collected minus the cash from 3-day event buyers. | Dollars | Day it was paid | Whop payments, and GHL Payment records for Shop Pay and Stripe; GHL orders for the 3-day event | Not checked separately. Its list opens from the number |
| 3-day event buyers' cash | Cash from people who bought a 3-day event ticket in the 45 days before they booked their call. With no call on record, the 45 days run back from their first high-ticket payment. It's in cash collected, but not in return on ad spend. | Dollars | Day it was paid | Whop payments, and GHL Payment records for Shop Pay and Stripe; GHL orders for the 3-day event | Not checked separately. Its list opens from the number |
| Cost per registrant | Ad spend divided by registrants, however they found the page. | Dollars | Spend and registrants in the same dates | Meta Ads, by campaign and day; GHL webinar form submissions | Its two parts were each counted separately |
| Cost per close | Ad spend divided by closes, 3-day event buyers included. | Dollars | Spend and closes in the same dates | Meta Ads, by campaign and day; GHL Sales Call | Its two parts were each counted separately |
| Landing page views | Times the registration page loaded from an ad, as Meta counts it. | Views | Day of the view | Meta Ads, by campaign and day: landing_page_views | Not checked separately. Its list opens from the number |
| Opt-in rate | Registrants who came through an ad, divided by landing page views. | People per view | Views and registrants in the same dates | Meta Ads, by campaign and day; GHL webinar form submissions: utm_source, utm_campaign | Its two parts were each counted separately |
| Registrants from ads | Registrants whose link says Facebook or Instagram, or carries an ad's campaign. | People | Day they registered | GHL webinar form submissions: utm_source, utm_campaign | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Registered for the webinar | People registered for the webinars held in these dates. Someone registered for two counts in both. | People per webinar | Day of the webinar | GHL webinar form submissions: session picked | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Attended the webinar | People in the webinar room, without the team or note-taker bots. Someone at two webinars counts in both. | People per webinar | Day of the webinar | Zoom from Nov 12, 2026. Team tracker sheet, typed by hand before that | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's |
| Webinar show rate | People who attended divided by people registered, for the webinars whose attendance is known. | People per webinar | Day of the webinar | Zoom, GHL webinar form submissions | Its two parts were each counted separately |
| Stayed for the pitch | People still in the webinar 45 minutes after its start time. Only known from Zoom. | People per webinar | Day of the webinar | Zoom: last time they left | Not checked separately. Its list opens from the number |
| $97 sales | $97 LEAP purchases the team typed into the tracker sheet for each webinar. Not in closes or cash collected. | Sales | Day of the webinar | Team tracker sheet, typed by hand | Counted separately with SQL on the raw records, December to date and the last 30 days. Also equal to the current dashboard's. The sheet itself is typed by hand |
| $97 cash | Dollars from the $97 sales on the tracker sheet. Not in cash collected. | Dollars | Day of the webinar | Team tracker sheet, typed by hand | Same rows as $97 sales |

## Rules used here

- **Showed comes from the GHL Sales Call outcome, and nothing else.** A past call with no outcome is Not logged, even when there's a recording or Zoom saw the prospect. Where Zoom or GHL's own calendar mark disagrees, the call is listed under What needs checking and the count stays as filed.
- **A result filed on a time that hasn't come yet** belongs to the call that happened. When a booking is moved, the closer can file the old call's result on the new time, and GHL copies the recording across. The result and recording go back to the earlier call, on its own day, and it's listed. With no earlier call to put it on, it isn't counted.
- **Only closed won is a close.** One sale filed on several calls is one close, dated by the first. It's a second sale only if a payment landed in between, or more than 30 days passed.
- **People, not records.** Two records are one person when they share a GHL contact, or a name plus an email or a phone. A record with no name joins on its email alone. A buyer is matched by the contact on the payment first, then by email. A match by email alone is counted and listed.
- **High ticket** is a Whop product that sells for $1,000 or more, or is named Ignite, 4M or Mastermind, and any Shop Pay or Stripe payment of $1,000 or more. A smaller payment counts when its buyer has a closed Sales Call, and on Whop only if it's a deposit. Otherwise it's left out and listed. A payment filed under any other processor can be a copy of a Whop payment, so it isn't counted. A refund comes off only when the payment it refunds was counted.
- **Who gets credit for cash:** the closer on the sale it belongs to, else on their latest attended call by then, else nobody.
- **3-day event buyers** bought a ticket in the 45 days before they booked their call. With no call on record, the 45 days run back from their first high-ticket payment, and they're listed.
- **Missing is never zero.** A sale with no contract value puts a plus sign on the total. A webinar with nothing typed has no data. With no ad spend there's no cost per anything.
- One status per person per range, first match wins: showed, no-show, not logged, upcoming, cancelled, rescheduled.
- **Return on ad spend, cost per registrant, cost per close and opt-in rate** count both sides from the day both were tracked, so neither side is short.
- Days are Pacific. Weeks start on Monday.
- Each period is compared with the one before it, and only when everything the number is made of was tracked for all of it. Call results start November 13, 2026. Shop Pay and Stripe payments start November 17, 2026.
- Filters start on everyone and everything. A registrant has no closer or call type until they book, so Marketing has neither filter. The webinar room doesn't say how people got there, so attendance can't be split by source or campaign.
- Someone's source and campaign are from their first registration, and count for their calls, payments and sale too. In registrant numbers they're from the first registration in the dates picked.
- When a split adds up to more than its number, someone had records in more than one part. The page says by how many.
- The Setter report runs `src/lib/setter-core.ts`, the same code as the Setter tab, once for the week and once per person, so its lists add up to its numbers.

## Next to the current pages

Since migration 028 the current pages count a call as attended by GHL's calendar mark first, then the Sales Call, then Zoom. This page goes by the Sales Call alone, so it shows fewer calls as showed until outcomes are logged. Every call where the two differ because of evidence is under What needs checking. A person who showed and then booked again stays in the show rate on both.

## Not settled

Each of these works one way today. The other way is a small change.

- **Cost per close** includes 3-day event buyers. Their ads aren't in the spend, so leaving them out would match return on ad spend.
- **Showed and prospects with a call** include follow-up calls.
- **$97 sales** are the team's typed count, by webinar day. GHL's own record of these buyers (the `leap-buyer` tag and LEAP Buyer Date) agrees with the sheet within one or two a day from October 27 to November 25, 2026, and has no buyer after that. Once GHL is filled in again it could be the source, with a list of people behind the number, which the sheet can't give.
- **Calls before November 13** are left out, because no results were logged then.

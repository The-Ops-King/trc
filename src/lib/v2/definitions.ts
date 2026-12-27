/**
 * What every number on /v2 means. The "What every number means" page and dashboards/trc-v2/METRICS.md are both made from this list,
 * and a test fails if a number on a page isn't here or the two differ.
 */
const CALL = "GHL Sales Call";
const PAID = "Whop payments, and GHL Payment records for Shop Pay and Stripe";
const REG = "GHL webinar form submissions";
const META = "Meta Ads, by campaign and day";
const SHEET = "Team tracker sheet, typed by hand";

/** since: which tracking start applies (model.since). A period that starts before it is never compared, and never read as zero. */
export type Since = "calls" | "payments" | "leads" | "spend" | "webinars";
export type Def = {
  key: string; name: string; better: "up" | "down" | "flat"; def: string; unit: string; date: string; from: string; since: Since[]; note?: string;
};

export const DEFS: Def[] = [
  { key: "cash", name: "Cash collected", better: "up", since: ["payments"], unit: "Dollars", date: "Day it was paid", from: `${PAID}: amount, paid date`,
    def: "High-ticket payments that landed, deposits included, minus refunds. Before processor fees. A payment under $1,000 counts when its buyer has a closed Sales Call, and on Whop only if it's a deposit. $97 sales and event tickets aren't in it.",
    note: "A Whop refund comes off on the day it was paid when Whop doesn't say which day it was refunded." },
  { key: "closes", name: "Closes", better: "up", since: ["calls"], unit: "Sales", date: "Day of the call it closed on", from: `${CALL}: disposition = closed_won`,
    def: "Sales closed, on any call including follow-ups. One sale filed on several calls is one close. A later close is a second sale only if a payment landed in between, or it's more than 30 days on." },
  { key: "closeRate", name: "Close rate", better: "up", since: ["calls"], unit: "Prospects", date: "Closes by close day, shows by call day", from: `${CALL}: disposition, outcome`,
    def: "Unique people who closed on any call, follow-ups included, divided by unique people who showed." },
  { key: "callClose", name: "Closes per booked call", better: "up", since: ["calls"], unit: "Calls", date: "Day of the call", from: `${CALL}: disposition, outcome, scheduled_at`,
    def: "Closes divided by every call on the calendar: showed, no-show, cancelled and not logged. It's always lower than close rate, because no-shows and cancellations are in it." },
  { key: "onCalendar", name: "Calls on the calendar", better: "up", since: ["calls"], unit: "Calls", date: "Day of the call", from: `${CALL}: scheduled_at, outcome`,
    def: "Every call whose time has passed: showed, no-show, cancelled and not logged, follow-ups included. A call that was moved counts on its new day only." },
  { key: "showRate", name: "Show rate", better: "up", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: outcome, scheduled_at`,
    def: "Unique prospects who showed, divided by those who showed or no-showed. The cancellations toggle adds people who cancelled and never rebooked." },
  { key: "booked", name: "Prospects with a call", better: "up", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: scheduled_at`,
    def: "Unique prospects with a Leap Welcome Call or follow-up scheduled in these dates, whatever came of it." },
  { key: "showed", name: "Showed", better: "up", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: outcome = showed`,
    def: "Unique prospects who attended at least one call in these dates, by the outcome filed in GHL. When Zoom disagrees the call is listed under what needs checking and the count stays as filed." },
  { key: "noshow", name: "No-shows", better: "down", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: outcome = no_show`,
    def: "Prospects who missed their call and didn't attend another one in these dates." },
  { key: "cancelled", name: "Cancelled", better: "down", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: outcome = cancelled`,
    def: "Prospects whose calls in these dates were cancelled, with no other result." },
  { key: "neverRebooked", name: "Cancelled, never rebooked", better: "down", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: outcome = cancelled, and no later call or booking`,
    def: "Prospects who cancelled in these dates and have no later call. These are the ones the cancellations toggle adds to show rate." },
  { key: "rescheduled", name: "Rescheduled", better: "down", since: ["calls"], unit: "Prospects", date: "Day of the original call", from: `${CALL}: outcome = rescheduled`,
    def: "Prospects whose call was moved and who have no other call in these dates. If no new call was ever booked, it's listed under what needs checking." },
  { key: "unlogged", name: "Not logged", better: "down", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: outcome is empty or still scheduled`,
    def: "Prospects whose call time has passed with no outcome filed. Never counted as a show or a no-show, even when a recording suggests it happened." },
  { key: "upcoming", name: "Upcoming", better: "up", since: ["calls"], unit: "Prospects", date: "Day of the call", from: `${CALL}: scheduled_at`,
    def: "Prospects whose call hasn't happened yet." },
  { key: "ahead", name: "Calls ahead", better: "up", since: ["calls"], unit: "Calls", date: "Today", from: `${CALL}: scheduled_at`,
    def: "Every call still to come, follow-ups included. Always from now on, whatever dates are picked." },
  { key: "followUpCalls", name: "Follow-up calls", better: "up", since: ["calls"], unit: "Calls", date: "Day of the call", from: `${CALL}: call_type = follow_up, or an earlier call that showed`,
    def: "Calls with someone who had already attended one, or marked as a follow-up, whatever the outcome." },
  { key: "daysToClose", name: "Typical days to close", better: "down", since: ["calls"], unit: "Days", date: "Day of the call it closed on", from: `${CALL}: scheduled_at, disposition`,
    def: "Median days from someone's first call to the call they closed on." },
  { key: "revenue", name: "Contract value", better: "up", since: ["calls"], unit: "Dollars", date: "Day of the call it closed on", from: `${CALL}: contract_value`,
    def: "Contract value of sales closed in these dates. A plus sign means at least one sale has no value filed, so the real total is higher." },
  { key: "deposits", name: "Deposits", better: "up", since: ["payments"], unit: "Payments", date: "Day it was paid", from: "GHL Payment records: type = deposit, or a Whop product named Deposit",
    def: "Deposit payments. A deposit isn't a close unless the deposits toggle is on, and one that becomes a sale still counts once. One under $1,000 from someone with no closed Sales Call is listed under What needs checking instead." },
  { key: "depositCash", name: "Deposit cash", better: "up", since: ["payments"], unit: "Dollars", date: "Day it was paid", from: "GHL Payment records: type = deposit, or a Whop product named Deposit",
    def: "Dollars from deposits. Already inside cash collected." },
  { key: "pending", name: "Pending payments", better: "down", since: ["payments"], unit: "Dollars", date: "Day it was started", from: "GHL Payment records and Whop payments: status = pending",
    def: "Payments started but not landed. Not in cash collected." },
  { key: "followUps", name: "To follow up", better: "down", since: ["calls"], unit: "Prospects", date: "Today", from: `${CALL}: disposition = follow_up. GHL calendar: bookings ahead`,
    def: "People whose latest attended call ended in \"follow up\", who haven't bought and have no call booked. Always as of today, whatever dates are picked." },
  { key: "leads", name: "Registrants", better: "up", since: ["leads"], unit: "People", date: "Day they registered", from: `${REG}: created date, name, email, phone`,
    def: "Unique people who registered for a webinar in these dates and gave a name with an email or phone. Someone who registered twice counts once." },
  { key: "leadToBooked", name: "Registrants who booked", better: "up", since: ["leads"], unit: "People", date: "Day they registered", from: `${REG} matched to GHL appointments`,
    def: "Of the people who registered in these dates, the share who have ever booked a call on any TRC calendar, cancelled ones included." },
  { key: "leadToClosed", name: "Registrants who bought", better: "up", since: ["leads", "payments"], unit: "People", date: "Day they registered", from: `${REG} matched to high-ticket payments`,
    def: "Of the people who registered in these dates, the share who have paid for high ticket since." },
  { key: "leadsBooked", name: "Registrants with a call booked", better: "up", since: ["leads"], unit: "People", date: "Day they registered", from: `${REG} matched to GHL appointments`,
    def: "People who registered in these dates and have ever booked a call on any TRC calendar, cancelled ones included." },
  { key: "leadsShowed", name: "Registrants who showed on a call", better: "up", since: ["leads", "calls"], unit: "People", date: "Day they registered", from: `${REG} matched to Sales Calls`,
    def: "People who registered in these dates and have attended a call since." },
  { key: "leadsClosed", name: "Registrants with a purchase", better: "up", since: ["leads", "payments"], unit: "People", date: "Day they registered", from: `${REG} matched to high-ticket payments`,
    def: "People who registered in these dates and have paid for high ticket since." },
  { key: "leadCash", name: "Cash from these registrants", better: "up", since: ["leads", "payments"], unit: "Dollars", date: "Day they registered", from: `${REG} matched to high-ticket payments`,
    def: "Everything paid for high ticket since registering, by the people who registered in these dates." },
  { key: "adSpend", name: "Ad spend", better: "flat", since: ["spend"], unit: "Dollars", date: "Day it was spent", from: `${META}: spend`,
    def: "What Meta charged for the webinar ads in these dates. Ads for the 3-day event are left out." },
  { key: "roas", name: "Return on ad spend", better: "up", since: ["spend", "payments"], unit: "Ratio", date: "Cash by day paid, spend by day spent", from: `${PAID}; ${META}`,
    def: "Cash collected without 3-day event buyers' cash, divided by ad spend. Their ads aren't in the spend, so their cash isn't in the return." },
  { key: "adCash", name: "Cash counted against ads", better: "up", since: ["payments"], unit: "Dollars", date: "Day it was paid", from: `${PAID}; GHL orders for the 3-day event`,
    def: "Cash collected minus the cash from 3-day event buyers." },
  { key: "eventCash", name: "3-day event buyers' cash", better: "up", since: ["payments"], unit: "Dollars", date: "Day it was paid", from: `${PAID}; GHL orders for the 3-day event`,
    def: "Cash from people who bought a 3-day event ticket in the 45 days before they booked their call. With no call on record, the 45 days run back from their first high-ticket payment. It's in cash collected, but not in return on ad spend." },
  { key: "costPerLead", name: "Cost per registrant", better: "down", since: ["spend", "leads"], unit: "Dollars", date: "Spend and registrants in the same dates", from: `${META}; ${REG}`,
    def: "Ad spend divided by registrants, however they found the page." },
  { key: "costPerClose", name: "Cost per close", better: "down", since: ["spend", "calls"], unit: "Dollars", date: "Spend and closes in the same dates", from: `${META}; ${CALL}`,
    def: "Ad spend divided by closes, 3-day event buyers included." },
  { key: "views", name: "Landing page views", better: "up", since: ["spend"], unit: "Views", date: "Day of the view", from: `${META}: landing_page_views`,
    def: "Times the registration page loaded from an ad, as Meta counts it." },
  { key: "optIn", name: "Opt-in rate", better: "up", since: ["spend", "leads"], unit: "People per view", date: "Views and registrants in the same dates", from: `${META}; ${REG}: utm_source, utm_campaign`,
    def: "Registrants who came through an ad, divided by landing page views." },
  { key: "adLeads", name: "Registrants from ads", better: "up", since: ["leads"], unit: "People", date: "Day they registered", from: `${REG}: utm_source, utm_campaign`,
    def: "Registrants whose link says Facebook or Instagram, or carries an ad's campaign." },
  { key: "webRegs", name: "Registered for the webinar", better: "up", since: ["webinars"], unit: "People per webinar", date: "Day of the webinar", from: `${REG}: session picked`,
    def: "People registered for the webinars held in these dates. Someone registered for two counts in both." },
  { key: "attended", name: "Attended the webinar", better: "up", since: ["webinars"], unit: "People per webinar", date: "Day of the webinar", from: `Zoom from Nov 12, 2026. ${SHEET} before that`,
    def: "People in the webinar room, without the team or note-taker bots. Someone at two webinars counts in both." },
  { key: "attendRate", name: "Webinar show rate", better: "up", since: ["webinars"], unit: "People per webinar", date: "Day of the webinar", from: `Zoom, ${REG}`,
    def: "People who attended divided by people registered, for the webinars whose attendance is known." },
  { key: "stayed", name: "Stayed for the pitch", better: "up", since: ["webinars"], unit: "People per webinar", date: "Day of the webinar", from: "Zoom: last time they left",
    def: "People still in the webinar 45 minutes after its start time. Only known from Zoom." },
  { key: "frontSales", name: "$97 sales", better: "up", since: ["webinars"], unit: "Sales", date: "Day of the webinar", from: SHEET,
    def: "$97 LEAP purchases the team typed into the tracker sheet for each webinar. Not in closes or cash collected." },
  { key: "frontCash", name: "$97 cash", better: "up", since: ["webinars"], unit: "Dollars", date: "Day of the webinar", from: SHEET,
    def: "Dollars from the $97 sales on the tracker sheet. Not in cash collected." },
];
export const DEF: Record<string, Def> = Object.fromEntries(DEFS.map((d) => [d.key, d]));

export type Card = { id: string; title: string; nums: string[]; chart: string[] };
export type Role = { name: string; top: string[]; cards: Card[] };

/** What each role sees: four top numbers, then a card per question. A role changes the view, never what someone may open. */
export const ROLES: Record<string, Role> = {
  owner: {
    name: "Owner", top: ["cash", "roas", "closeRate", "showRate"],
    cards: [
      { id: "money", title: "What came in?", nums: ["cash", "pending", "revenue"], chart: ["cash"] },
      { id: "sales", title: "Are they buying?", nums: ["closes", "closeRate", "daysToClose"], chart: ["closes"] },
      { id: "ads", title: "Are ads paying off?", nums: ["adSpend", "roas", "costPerClose"], chart: ["adSpend"] },
      { id: "shows", title: "Are people showing up?", nums: ["booked", "showed", "showRate"], chart: ["showed", "noshow"] },
      { id: "leak", title: "Where do calls fall through?", nums: ["noshow", "cancelled", "unlogged"], chart: ["noshow", "cancelled", "unlogged"] },
      { id: "webinar", title: "Is the webinar filling up?", nums: ["leads", "attended", "frontSales"], chart: ["leads"] },
    ],
  },
  marketing: {
    name: "Marketing", top: ["roas", "leads", "costPerLead", "attendRate"],
    cards: [
      { id: "ads", title: "What do the ads bring in?", nums: ["adSpend", "leads", "costPerLead"], chart: ["leads"] },
      { id: "page", title: "Does the page convert?", nums: ["views", "adLeads", "optIn"], chart: ["views"] },
      { id: "room", title: "Do they come to the webinar?", nums: ["webRegs", "attended", "stayed"], chart: ["attended"] },
      { id: "front", title: "Do they buy the $97?", nums: ["frontSales", "frontCash"], chart: ["frontSales"] },
      { id: "book", title: "Do they book and buy?", nums: ["leadToBooked", "leadToClosed", "leadCash"], chart: ["leadsBooked"] },
      { id: "worth", title: "What does a sale cost?", nums: ["costPerClose", "adCash", "eventCash"], chart: ["adCash"] },
    ],
  },
  sales: {
    name: "Sales", top: ["cash", "closes", "closeRate", "showRate"],
    cards: [
      { id: "next", title: "Who needs a follow-up?", nums: ["followUps", "followUpCalls", "ahead"], chart: ["followUpCalls"] },
      { id: "shows", title: "Are calls showing up?", nums: ["showed", "noshow", "unlogged"], chart: ["showed", "noshow"] },
      { id: "calls", title: "What does each call turn into?", nums: ["onCalendar", "callClose", "closes"], chart: ["closes"] },
      { id: "money", title: "What did we collect?", nums: ["cash", "pending", "revenue"], chart: ["cash"] },
      { id: "leak", title: "Which calls got away?", nums: ["cancelled", "rescheduled", "neverRebooked"], chart: ["cancelled", "rescheduled"] },
      { id: "deposits", title: "Any deposits to turn into sales?", nums: ["deposits", "depositCash"], chart: ["depositCash"] },
    ],
  },
};

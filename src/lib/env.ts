// Server-only environment access. Optional integrations return null when not
// configured, so the dashboard runs with whatever sources are connected.
import "server-only";

function read(name: string): string | null {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : null;
}

export const env = {
  dashboardPassword: () => read("DASHBOARD_PASSWORD"),
  cronSecret: () => read("CRON_SECRET"),
  ghl: () => {
    const token = read("GHL_PIT");
    const locationId = read("GHL_LOCATION") ?? read("GHL_LOCATION_ID");
    return token && locationId ? { token, locationId } : null;
  },
  whop: () => {
    const key = read("WHOP_API_KEY");
    return key ? { key } : null;
  },
  /** Tiffany's own Stripe, read only by the nightly check (recount.ts): the page's Stripe sales come from GHL's Payment records. */
  stripe: () => {
    const key = read("TRC_STRIPE_KEY");
    return key ? { key } : null;
  },
  meta: () => {
    const token = read("META_ACCESS_TOKEN");
    const account = read("META_AD_ACCOUNT_ID");
    if (!token || !account) return null;
    return {
      token,
      adAccountId: account.startsWith("act_") ? account : `act_${account}`,
      apiVersion: read("META_API_VERSION") ?? "v24.0",
      campaignFilter: read("META_CAMPAIGN_FILTER"),
      campaignExclude: read("META_CAMPAIGN_EXCLUDE"),
    };
  },
  zoom: () => {
    const accountId = read("ZOOM_ACCOUNT_ID");
    const clientId = read("ZOOM_CLIENT_ID");
    const clientSecret = read("ZOOM_CLIENT_SECRET");
    return accountId && clientId && clientSecret ? { accountId, clientId, clientSecret } : null;
  },
  /** The Zoom "Webhook only" app's Secret Token: verifies Zoom's joined/left events (no Server-to-Server OAuth needed). */
  zoomWebhookSecret: () => read("ZOOM_WEBHOOK_SECRET_TOKEN"),
  /** The secret path segment of the Kajabi purchase webhook (api/webhooks/kajabi/<token>): Kajabi does not sign its webhooks. */
  kajabiWebhookToken: () => read("KAJABI_WEBHOOK_TOKEN"),
  /** Kajabi offer ids that are LEAP, comma separated. Unset: any offer whose title says LEAP (kajabi-core.ts isLeapOffer). */
  kajabiLeapOfferIds: () => (read("KAJABI_LEAP_OFFER_IDS") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  /** LEAP_BUYERS=live writes Kajabi buyers to GHL; anything else is a dry run that only logs what it would write. */
  leapBuyersLive: () => read("LEAP_BUYERS") === "live",
  /** The #trc-sales-leap-purchase incoming webhook (TRC Ops app): every LEAP buyer is posted there. */
  slackLeapWebhookUrl: () => read("SLACK_LEAP_WEBHOOK_URL"),
  /** LEAP_ALERT=live posts each LEAP buyer to #trc-sales-leap-purchase; anything else only logs the post it would make. */
  leapAlertLive: () => read("LEAP_ALERT") === "live",
  slackWebhookUrl: () => read("SLACK_WEBHOOK_URL"),
  /** Where sync problems are posted (sync-health.ts); falls back to the daily report's webhook. */
  slackAlertWebhookUrl: () => read("SLACK_ALERT_WEBHOOK_URL") ?? read("SLACK_WEBHOOK_URL"),
  dashboardUrl: () => read("DASHBOARD_URL") ?? "https://trc.jtylerray.com",
};

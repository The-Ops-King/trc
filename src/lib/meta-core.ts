/**
 * Which Meta campaigns count as webinar ad spend. META_CAMPAIGN_FILTER (a regex) keeps only the campaigns it matches;
 * META_CAMPAIGN_EXCLUDE (a regex) leaves out the ones it matches, such as the 3-day event's "3 Day - ..." campaigns
 * (Tyler, 2026-12-18: the dash's ad spend should be the KPI sheet's, which has no 3-day event spend). Both are case-insensitive.
 */
export type CampaignRule = { campaignFilter: string | null; campaignExclude: string | null };

export function campaignKept(rule: CampaignRule): (campaignName: string | null) => boolean {
  const keep = rule.campaignFilter ? regex("META_CAMPAIGN_FILTER", rule.campaignFilter) : null;
  const drop = rule.campaignExclude ? regex("META_CAMPAIGN_EXCLUDE", rule.campaignExclude) : null;
  return (name) => {
    const n = name ?? "";
    return (!keep || keep.test(n)) && !(drop && drop.test(n));
  };
}

/** A setting's regex, or an error that names the setting (shown as the Meta sync's failure) instead of a bare SyntaxError. */
function regex(setting: string, source: string): RegExp {
  try { return new RegExp(source, "i"); } catch { throw new Error(`${setting} is not a valid regular expression: ${source}`); }
}

/** The rule as one string, kept on the sync cursor: when it changes, every stored day is read again under the new rule. */
export const ruleKey = (rule: CampaignRule) => JSON.stringify([rule.campaignFilter ?? null, rule.campaignExclude ?? null]);

// Default dates and amounts of the airtime campaign (airtime-campaign.ts), safe to use in the browser
// for copy shown before sign-in. The server's dates can be moved with AIRTIME_CAMPAIGN_START_AT /
// AIRTIME_CAMPAIGN_END_AT; signed-in screens use the server's.
export const CAMPAIGN_DEFAULT_START = '2026-12-09T00:00:00+01:00'
export const CAMPAIGN_DEFAULT_END = '2027-01-09T00:00:00+01:00'
export const WELCOME_NGN = 100
export const DAILY_NGN = 50

/** Whether the campaign runs at this time on its default dates. */
export const campaignLiveByDefault = (now = Date.now()) => now >= Date.parse(CAMPAIGN_DEFAULT_START) && now < Date.parse(CAMPAIGN_DEFAULT_END)

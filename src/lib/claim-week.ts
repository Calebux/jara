import { formatEther, getAddress } from 'viem'
import { ubiClaimPeriod } from './chain'
import { airtimeWei, CampaignError, grantAirtimeCredit, granted, selfClaimedPeriod } from './airtime-campaign'
import { creditWei } from './credit'
import { run } from './db'
import { ngnPerGd } from './price'
import type { User } from './users'

// Claim Week: a weekly bounty for claiming your own G$ every day (it replaced the daily ₦50 spin).
//   - Each day someone claims their own daily G$ from their own wallet (self-claim.ts), they get
//     G$ CLAIM_WEEK_DAILY_GD (default 1,000) of airtime credit, once per GoodDollar identity per claim day.
//   - A leaderboard counts those days, Monday to Monday at 1 PM Nigeria time (12:00 UTC, when the
//     GoodDollar claim day resets). At the end of the week the top CLAIM_WEEK_PLACES (default 10) win
//     ₦CLAIM_WEEK_PRIZE_NGN (default 1,000) of airtime. A tie goes to whoever reached their count first.
//   - Only claims people make themselves count. A claim Jara makes for them doesn't.
// Everything is airtime credit (airtime-campaign.ts): it shows in the Airtime jar, buys airtime and data
// only, can't be withdrawn, and is refused once the treasury can't cover it. Prizes are added the next
// time a winner opens Jara, so nothing has to run at midnight.
// CLAIM_WEEK_START_AT / CLAIM_WEEK_END_AT (date or ms) set when it runs.

const DAY = 86_400_000
const WEEK = 7 * DAY
/** Monday 21 Dec 2026, 12:00 UTC: weeks run from this, seven days at a time. */
const ANCHOR = Date.parse('2026-12-21T12:00:00Z')
const DEFAULT_START = '2026-12-21T12:00:00Z'
const DEFAULT_END = '2027-02-01T12:00:00Z'

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v)
  return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : fallback
}
const time = (v: string | undefined, fallback: string) => {
  const t = v ? (/^\d+$/.test(v) ? Number(v) : Date.parse(v)) : NaN
  return Number.isFinite(t) ? t : Date.parse(fallback)
}

export function claimWeekConfig() {
  return {
    startAt: time(process.env.CLAIM_WEEK_START_AT, DEFAULT_START),
    endAt: time(process.env.CLAIM_WEEK_END_AT, DEFAULT_END),
    dailyGd: num(process.env.CLAIM_WEEK_DAILY_GD, 1000),
    prizeNgn: num(process.env.CLAIM_WEEK_PRIZE_NGN, 1000),
    places: Math.max(1, Math.floor(num(process.env.CLAIM_WEEK_PLACES, 10))),
  }
}

/** The week containing this time: [start, end). */
export function weekOf(at: number) {
  const n = Math.floor((at - ANCHOR) / WEEK)
  const start = ANCHOR + n * WEEK
  return { start, end: start + WEEK }
}

export function claimWeekPhase(now = Date.now()): 'soon' | 'live' | 'ended' {
  const { startAt, endAt } = claimWeekConfig()
  return now < startAt ? 'soon' : now < endAt ? 'live' : 'ended'
}

export interface LeaderRow { rank: number; root: string; name: string; days: number }

/** Shown on the board: first name and an initial, or a short wallet if they have no name. */
export function boardName(name: string | null, root: string): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return `${root.slice(0, 6)}…${root.slice(-4)}`
  const first = parts[0].slice(0, 16)
  return parts[1] ? `${first} ${parts[1][0].toUpperCase()}.` : first
}

/**
 * Days each identity claimed its own G$ in the week, best first. A tie goes to whoever reached their
 * count first (their last counted claim was earlier). Grouped by GoodDollar identity, so two Jara
 * accounts on one verified wallet are one entry.
 */
export async function leaderboard(week: { start: number; end: number }, limit?: number): Promise<LeaderRow[]> {
  const { startAt, endAt } = claimWeekConfig()
  const from = Math.max(week.start, startAt)
  const to = Math.min(week.end, endAt)
  if (from >= to) return []
  const rows = (await run(
    `SELECT LOWER(u.root_address) AS root, MAX(u.name) AS name, COUNT(DISTINCT a.operation_id) AS days, MAX(a.created_at) AS last
       FROM activity a JOIN users u ON u.id = a.user_id
      WHERE a.type = 'claim' AND a.status = 'done' AND a.amount_wei != '0' AND a.title LIKE '%UBI from your wallet'
        AND a.created_at >= ? AND a.created_at < ? AND u.root_address IS NOT NULL
      GROUP BY LOWER(u.root_address)
      ORDER BY days DESC, last ASC, root ASC
      ${limit ? 'LIMIT ?' : ''}`,
    limit ? [from, to, limit] : [from, to],
  )).rows
  return rows.map((r, i) => {
    const root = getAddress(String(r.root))
    return { rank: i + 1, root, name: boardName((r.name as string | null) ?? null, root), days: Math.min(7, Number(r.days)) }
  })
}

const dayId = (root: string, periodId: string) => `claimweek-day:${root.toLowerCase()}:${periodId}`
const prizeId = (root: string, weekStart: number) => `claimweek-prize:${root.toLowerCase()}:${weekStart}`

/**
 * Today's Claim Week airtime, once the person has claimed this claim day's G$ from their own wallet.
 * Safe to call any time: it does nothing before that claim, after the grant, or outside Claim Week.
 */
export async function grantClaimDay(user: User): Promise<{ added: boolean; gd: number }> {
  const { dailyGd } = claimWeekConfig()
  if (claimWeekPhase() !== 'live' || !user.connected || !user.rootAddress || dailyGd <= 0) return { added: false, gd: 0 }
  const period = await ubiClaimPeriod()
  if (!(await selfClaimedPeriod(user, period.id))) return { added: false, gd: 0 }
  return grantAirtimeCredit(user, dayId(user.rootAddress, period.id), BigInt(Math.round(dailyGd)) * 10n ** 18n,
    'Claim Week: daily claim', `🗓️ G$ ${dailyGd.toLocaleString('en-US')} airtime credit for claiming today (Claim Week)`,
    'Claim Week airtime has all been given out for now. Your day still counts on the leaderboard.')
}

/**
 * Last week's prize, if this person finished in the top places. Added once, the first time they open
 * Jara after the week ends. Returns where they finished, or null if they didn't take part.
 */
export async function grantLastWeekPrize(user: User, now = Date.now()): Promise<{ rank: number; days: number; won: boolean; added: boolean } | null> {
  if (!user.rootAddress) return null
  const { startAt, endAt, prizeNgn, places } = claimWeekConfig()
  const last = weekOf(weekOf(now).start - 1)
  if (last.end <= startAt || last.start >= endAt) return null
  const me = (await leaderboard(last)).find((r) => r.root.toLowerCase() === user.rootAddress!.toLowerCase())
  if (!me) return null
  const won = me.rank <= places && prizeNgn > 0
  if (!won) return { rank: me.rank, days: me.days, won, added: false }
  const id = prizeId(user.rootAddress, last.start)
  if (await granted(id)) return { rank: me.rank, days: me.days, won, added: true }
  const r = await grantAirtimeCredit(user, id, await airtimeWei(prizeNgn), `Claim Week prize: #${me.rank}`,
    `🏆 ₦${prizeNgn.toLocaleString('en-US')} airtime: you finished #${me.rank} in Claim Week`,
    'Your Claim Week prize is waiting for the treasury to be topped up. It’s saved for you.')
  return { rank: me.rank, days: me.days, won, added: r.added || (await granted(id)) }
}

export interface ClaimWeekState {
  phase: 'soon' | 'live' | 'ended'
  startAt: number
  endAt: number
  weekStart: number
  weekEnd: number
  dailyGd: number
  prizeNgn: number
  places: number
  /** The top places this week. */
  top: { rank: number; name: string; days: number; me: boolean }[]
  /** This person this week: null if they haven't claimed yet. */
  me: { rank: number; days: number } | null
  /** How many people are on the board this week. */
  players: number
  /** Whether they've claimed their own G$ today. */
  claimedToday: boolean
  /** Last week's result, if they took part. */
  lastWeek: { rank: number; days: number; won: boolean; added: boolean } | null
  airtimeCreditNgn: number
}

export async function claimWeekState(user: User, now = Date.now()): Promise<ClaimWeekState> {
  const cfg = claimWeekConfig()
  const phase = claimWeekPhase(now)
  const week = weekOf(Math.min(Math.max(now, cfg.startAt), cfg.endAt - 1))
  const board = phase === 'soon' ? [] : await leaderboard(week)
  const root = user.rootAddress?.toLowerCase() ?? null
  const mine = root ? board.find((r) => r.root.toLowerCase() === root) ?? null : null
  const period = phase === 'live' && user.rootAddress ? await ubiClaimPeriod().catch(() => null) : null
  const [credit, rate] = await Promise.all([creditWei(user.id, undefined, 'airtime'), ngnPerGd()])
  const lastWeek = await grantLastWeekPrize(user, now).catch((err) => {
    if (!(err instanceof CampaignError)) console.warn('[claim-week] prize deferred', user.id, err instanceof Error ? err.message : 'error')
    return null
  })
  return {
    phase,
    startAt: cfg.startAt,
    endAt: cfg.endAt,
    weekStart: week.start,
    weekEnd: week.end,
    dailyGd: cfg.dailyGd,
    prizeNgn: cfg.prizeNgn,
    places: cfg.places,
    top: board.slice(0, cfg.places).map((r) => ({ rank: r.rank, name: r.name, days: r.days, me: r.root.toLowerCase() === root })),
    me: mine ? { rank: mine.rank, days: mine.days } : null,
    players: board.length,
    claimedToday: period ? await selfClaimedPeriod(user, period.id) : false,
    lastWeek,
    airtimeCreditNgn: Math.floor(Number(formatEther(credit)) * rate),
  }
}

/** For the stats: people on the board, days claimed and airtime given. */
export async function claimWeekTotals() {
  const r = (await run(`SELECT
      COUNT(CASE WHEN id LIKE 'claimweek-day:%' THEN 1 END) AS days,
      COUNT(DISTINCT CASE WHEN id LIKE 'claimweek-day:%' THEN user_id END) AS people,
      COUNT(CASE WHEN id LIKE 'claimweek-prize:%' THEN 1 END) AS prizes,
      COALESCE(SUM(CASE WHEN id LIKE 'claimweek-%' THEN CAST(amount_wei AS REAL) ELSE 0 END), 0) AS granted
    FROM credit_entries WHERE pool = 'airtime'`)).rows[0]
  return { claimDays: Number(r.days), people: Number(r.people), prizes: Number(r.prizes), grantedGd: Math.round(Number(r.granted) / 1e18) }
}

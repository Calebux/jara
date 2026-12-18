'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { readApiResponse } from '@/lib/api-response'
import type { ClaimWeekState } from '@/lib/claim-week'
import { Icon } from './Icon'

// Claim Week (lib/claim-week.ts): claim your own G$ every day, get airtime credit for each day, and the
// week's top claimers win airtime. The card shows where the person stands, today's Claim button, the
// leaderboard, and the free airtime waiting in their Airtime jar.

const when = (ms: number) => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', hour12: true }).format(ms)
const naira = (n: number) => `₦${n.toLocaleString('en-US')}`
const gd = (n: number) => `G$ ${n.toLocaleString('en-US')}`
const medal = (rank: number) => (rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : null)

export function ClaimWeekCard({ refreshKey, claimerActive, claim, onTurnOn, onBuy }: {
  /** Changes whenever the account might have changed (a claim, a payment), to reload the card. */
  refreshKey: string
  claimerActive: boolean
  /** Today's Claim button (SelfClaimCard, bare). */
  claim?: ReactNode
  /** Where people who haven't turned on G$ yet go to do it. */
  onTurnOn: () => void
  /** Open the airtime sheet for this many naira. */
  onBuy?: (amountNgn: number) => void
}) {
  const [w, setW] = useState<ClaimWeekState | null>(null)
  const [all, setAll] = useState(false)
  const load = useCallback(() => {
    fetch('/api/claim-week', { cache: 'no-store' }).then((r) => readApiResponse<ClaimWeekState>(r)).then(setW).catch(() => setW(null))
  }, [])
  useEffect(() => { load() }, [load, refreshKey])

  if (!w || w.phase === 'soon') return null
  const credit = w.airtimeCreditNgn
  if (w.phase === 'ended' && credit < 50) return null
  const shown = all ? w.top : w.top.slice(0, 5)
  const meOutside = w.me && w.me.rank > shown.length
  const toPrize = w.me && w.me.rank > w.places && w.top.length ? w.top[w.top.length - 1].days - w.me.days + 1 : null

  return (
    <section className="app-card overflow-hidden" aria-label="Claim Week">
      <div className="bg-[#edf2e8] px-5 py-4 sm:px-6">
        <p className="text-[11px] font-bold tracking-[0.14em] text-forest/70 uppercase">Claim Week · {w.phase === 'live' ? `ends ${when(w.weekEnd)}` : 'ended'}</p>
        <h2 className="mt-1 text-xl font-bold tracking-tight">Claim every day. Top {w.places} win {naira(w.prizeNgn)} airtime 🏆</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink/65">
          Claim your own G$ on Jara each day for {gd(w.dailyGd)} airtime credit. The {w.places} people who claim on the most days this week win {naira(w.prizeNgn)} airtime each.
        </p>
      </div>

      <div className="grid gap-4 p-5 sm:p-6">
        {w.lastWeek && (
          <p className={`rounded-2xl p-3 text-sm font-semibold ${w.lastWeek.won ? 'bg-crest/30 text-ink' : 'bg-ink/5 text-ink/70'}`}>
            {w.lastWeek.won
              ? (w.lastWeek.added ? `🏆 You finished #${w.lastWeek.rank} last week. Your ${naira(w.prizeNgn)} airtime is in your Airtime jar!` : `🏆 You finished #${w.lastWeek.rank} last week. Your ${naira(w.prizeNgn)} airtime is saved for you and will be added soon.`)
              : `Last week you finished #${w.lastWeek.rank} with ${w.lastWeek.days} day${w.lastWeek.days === 1 ? '' : 's'}. New week, new chance!`}
          </p>
        )}

        {w.phase === 'live' && (
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex gap-1.5" aria-label={`${w.me?.days ?? 0} of 7 days claimed this week`}>
              {Array.from({ length: 7 }, (_, i) => (
                <span key={i} className={`grid h-7 w-7 place-items-center rounded-full text-xs font-bold ${i < (w.me?.days ?? 0) ? 'bg-forest text-cream' : 'bg-ink/5 text-ink/35'}`}>{i < (w.me?.days ?? 0) ? '✓' : i + 1}</span>
              ))}
            </div>
            <p className="text-sm">
              <b>{w.me?.days ?? 0} of 7 days</b>
              {w.me ? <span className="text-ink/60"> · you’re #{w.me.rank} of {w.players}</span> : <span className="text-ink/60"> · claim today to get on the board</span>}
            </p>
          </div>
        )}

        {w.phase === 'live' && (
          w.claimedToday ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-forest"><Icon name="check" className="h-4 w-4" /> Today counts. Come back tomorrow and claim again.</p>
          ) : claimerActive ? (
            claim
          ) : (
            <p className="text-sm"><b>Turn on G$ to join Claim Week.</b> <button onClick={onTurnOn} className="font-bold text-forest underline">Turn on G$ →</button></p>
          )
        )}
        {toPrize !== null && toPrize > 0 && w.phase === 'live' && <p className="text-xs text-ink/55">Claim on {toPrize} more day{toPrize === 1 ? '' : 's'} this week to pass #{w.places} and win.</p>}

        <div className="rounded-2xl border border-forest/15">
          <p className="border-b border-forest/10 px-4 py-2.5 text-xs font-bold tracking-wider text-ink/45 uppercase">Leaderboard · this week</p>
          {w.top.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink/55">No claims yet this week. Be the first on the board!</p>
          ) : (
            <ol>
              {shown.map((r) => <Row key={r.rank} rank={r.rank} name={r.me ? `${r.name} (you)` : r.name} days={r.days} me={r.me} prize={r.rank <= w.places} />)}
              {meOutside && w.me && <><li className="px-4 py-1 text-center text-xs text-ink/35">…</li><Row rank={w.me.rank} name="You" days={w.me.days} me prize={false} /></>}
            </ol>
          )}
          {w.top.length > 5 && (
            <button onClick={() => setAll((v) => !v)} className="w-full border-t border-forest/10 px-4 py-2.5 text-sm font-bold text-forest hover:bg-forest/5">{all ? 'Show less' : `See the full top ${w.places}`}</button>
          )}
        </div>

        {credit >= 50 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold tracking-wider text-ink/45 uppercase">In your Airtime jar</p>
              <p className="text-2xl font-bold tracking-tight">{naira(credit)} <span className="text-sm font-semibold text-ink/50">free airtime</span></p>
            </div>
            {onBuy && <button onClick={() => onBuy(Math.floor(credit / 50) * 50)} className="app-button bg-crest text-ink hover:bg-crest-soft"><Icon name="arrow" className="h-4 w-4 -rotate-45" /> Buy airtime</button>}
          </div>
        )}
        {credit > 0 && credit < 50 && <p className="text-xs text-ink/55">{naira(credit)} free airtime saved. Airtime starts from ₦50, so it adds up with your next days.</p>}

        <p className="text-[11px] leading-relaxed text-ink/45">Only claims you make yourself count, one entry per GoodDollar account. Weeks run Monday 1 PM to Monday 1 PM (Nigeria time); a tie goes to whoever got there first. Free airtime is for airtime and data in Jara only and can’t be withdrawn, while it lasts.</p>
      </div>
    </section>
  )
}

function Row({ rank, name, days, me, prize }: { rank: number; name: string; days: number; me: boolean; prize: boolean }) {
  return (
    <li className={`flex items-center gap-3 px-4 py-2.5 text-sm ${me ? 'bg-crest/25 font-bold' : ''}`}>
      <span className="w-7 shrink-0 text-center font-bold text-ink/55">{medal(rank) ?? `#${rank}`}</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="shrink-0 font-semibold">{days} day{days === 1 ? '' : 's'}</span>
      {prize && <span className="shrink-0 text-xs" aria-label="In the prize places">🏆</span>}
    </li>
  )
}

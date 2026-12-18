'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { readApiResponse } from '@/lib/api-response'
import type { ClaimWeekState } from '@/lib/claim-week'
import { Icon } from './Icon'

// Claim Week, Jara's weekly bounty (lib/claim-week.ts): one fixed airtime prize pool a week and three
// ways to win: top claimers, shoppers and daily streaks. The card shows the pool, today's Claim button,
// where the person stands in each prize, the top claimers, and the free airtime in their Airtime jar.

const when = (ms: number) => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', hour12: true }).format(ms)
const naira = (n: number) => `₦${n.toLocaleString('en-US')}`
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
  const load = useCallback(() => {
    fetch('/api/claim-week', { cache: 'no-store' }).then((r) => readApiResponse<ClaimWeekState>(r)).then(setW).catch(() => setW(null))
  }, [])
  useEffect(() => { load() }, [load, refreshKey])

  if (!w || w.phase === 'soon') return null
  const credit = w.airtimeCreditNgn
  if (w.phase === 'ended' && credit < 50) return null
  const live = w.phase === 'live'
  const places = w.topPrizesNgn.length
  const last = w.lastWeek

  return (
    <section className="app-card overflow-hidden" aria-label="Claim Week">
      <div className="bg-forest px-5 py-4 text-cream sm:px-6">
        <p className="text-[11px] font-bold tracking-[0.14em] text-crest uppercase">Claim Week · {live ? `ends ${when(w.weekEnd)}` : 'ended'}</p>
        <h2 className="mt-1 text-xl font-bold tracking-tight">{naira(w.poolNgn)} airtime up for grabs 🎁</h2>
        <p className="mt-1 text-sm leading-relaxed text-cream/80">Three ways to win every week, and you can win more than one. Prizes land in your Airtime jar.</p>
      </div>

      <div className="grid gap-4 p-5 sm:p-6">
        {last && last.totalNgn > 0 && (
          <p className="rounded-2xl bg-crest/30 p-3 text-sm font-semibold">
            🎉 Last week you won {naira(last.totalNgn)} airtime{last.top ? ` (#${last.top.rank} claimer)` : ''}. {last.added ? 'It’s in your Airtime jar!' : 'It’s saved for you and will be added soon.'}
          </p>
        )}

        {live && (
          w.claimedToday ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-forest"><Icon name="check" className="h-4 w-4" /> Today counts. Come back tomorrow and claim again.</p>
          ) : claimerActive ? (
            claim
          ) : (
            <p className="text-sm"><b>Turn on G$ to join Claim Week.</b> <button onClick={onTurnOn} className="font-bold text-forest underline">Turn on G$ →</button></p>
          )
        )}

        <ul className="grid gap-2">
          <Way icon="🏆" title={`Top ${places} claimers`} prize={w.topPrizesNgn.map(naira).join(' · ')}
            rule="Claim your own G$ on the most days this week."
            you={w.me.rank ? `You: ${w.me.days} day${w.me.days === 1 ? '' : 's'}, #${w.me.rank} of ${w.players}` : 'You: not on the board yet'}
            hit={Boolean(w.winning.top)} />
          <Way icon="🛍️" title="Shoppers" prize={`${naira(w.spendersNgn)} shared`}
            rule={`Buy anything in Jara ${w.spendsNeeded} times this week: airtime, data, light or exam practice.`}
            you={`You: ${Math.min(w.me.spends, w.spendsNeeded)} of ${w.spendsNeeded}${w.spenders ? ` · ${w.spenders} qualified so far` : ''}`}
            hit={w.winning.spenderNgn > 0} />
          <Way icon="🔥" title={`${w.streakNeeded}-day streak`} prize={`${naira(w.streakNgn)} shared`}
            rule={`Claim your own G$ ${w.streakNeeded} days in a row this week.`}
            you={`You: ${Math.min(w.me.streak, w.streakNeeded)} of ${w.streakNeeded} in a row${w.streakers ? ` · ${w.streakers} qualified so far` : ''}`}
            hit={w.winning.streakNgn > 0} />
        </ul>
        {live && w.winning.totalNgn > 0 && <p className="text-sm font-bold text-forest">If the week ended now, you’d win {naira(w.winning.totalNgn)} airtime.</p>}

        <div className="rounded-2xl border border-forest/15">
          <p className="border-b border-forest/10 px-4 py-2.5 text-xs font-bold tracking-wider text-ink/45 uppercase">Top claimers · this week</p>
          {w.top.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink/55">No claims yet this week. Be the first on the board!</p>
          ) : (
            <ol>
              {w.top.map((r) => <Row key={r.rank} rank={r.rank} name={r.me ? `${r.name} (you)` : r.name} days={r.days} me={r.me} />)}
              {w.me.rank && w.me.rank > w.top.length && <><li className="px-4 py-1 text-center text-xs text-ink/35">…</li><Row rank={w.me.rank} name="You" days={w.me.days} me /></>}
            </ol>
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
        {credit > 0 && credit < 50 && <p className="text-xs text-ink/55">{naira(credit)} free airtime saved. Airtime starts from ₦50, so it adds up with your next prize.</p>}

        <p className="text-[11px] leading-relaxed text-ink/45">GoodDollar-verified only, one entry per GoodDollar account. Only claims you make yourself count. Weeks run Monday 1 PM to Monday 1 PM (Nigeria time); a tie goes to whoever got there first; shared prizes are split equally. Prizes are free airtime for airtime and data in Jara and can’t be withdrawn.</p>
      </div>
    </section>
  )
}

function Way({ icon, title, prize, rule, you, hit }: { icon: string; title: string; prize: string; rule: string; you: string; hit: boolean }) {
  return (
    <li className={`rounded-2xl p-3.5 ${hit ? 'bg-crest/25 ring-1 ring-crest' : 'bg-[#f4f5ef]'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="font-bold"><span aria-hidden="true">{icon}</span> {title}</p>
        <p className="text-xs font-bold text-forest">{prize}</p>
      </div>
      <p className="mt-0.5 text-xs text-ink/60">{rule}</p>
      <p className="mt-1 text-xs font-semibold">{hit ? '✓ ' : ''}{you}</p>
    </li>
  )
}

function Row({ rank, name, days, me }: { rank: number; name: string; days: number; me: boolean }) {
  return (
    <li className={`flex items-center gap-3 px-4 py-2.5 text-sm ${me ? 'bg-crest/25 font-bold' : ''}`}>
      <span className="w-7 shrink-0 text-center font-bold text-ink/55">{medal(rank) ?? `#${rank}`}</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="shrink-0 font-semibold">{days} day{days === 1 ? '' : 's'}</span>
    </li>
  )
}

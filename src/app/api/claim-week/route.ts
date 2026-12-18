import { NextResponse } from 'next/server'
import { apiFailure } from '@/lib/api-error'
import { claimWeekState, grantClaimDay } from '@/lib/claim-week'
import { requireUser } from '@/lib/session'

export const dynamic = 'force-dynamic'

// Claim Week (lib/claim-week.ts): this week's leaderboard, where the person stands, and last week's prize.
// Reading it also catches up today's airtime for a claim that was confirmed but not yet credited, and
// adds last week's prize the first time a winner opens Jara.
export async function GET() {
  const user = await requireUser()
  if (user instanceof NextResponse) return user
  try {
    await grantClaimDay(user).catch((err) => console.warn('[claim-week] daily catch-up deferred', user.id, err instanceof Error ? err.message : 'error'))
    return NextResponse.json(await claimWeekState(user), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return apiFailure(err, 'claim-week')
  }
}

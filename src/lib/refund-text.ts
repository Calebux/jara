import { formatEther } from 'viem'

// Where a failed bill's G$ went, in words. A refund can be in three places, and people look for it in
// their wallet first, so each part says plainly where it is. Free airtime never goes to a wallet.

export interface RefundedPayment {
  amountWei: bigint
  /** Part paid with Jara credit of either kind (0 on credit payments made before the two were split). */
  creditWei: bigint
  /** Part of creditWei that was free airtime (the Airtime jar). */
  airtimeCreditWei: bigint
  source: string
  refundAddress: string
}

export function readRefund(row: Record<string, unknown> | undefined, amountWei: bigint): RefundedPayment {
  return {
    amountWei,
    creditWei: BigInt(String(row?.credit_wei ?? '0')),
    airtimeCreditWei: BigInt(String(row?.airtime_credit_wei ?? '0')),
    source: String(row?.source ?? ''),
    refundAddress: String(row?.refund_address ?? ''),
  }
}

const gd = (wei: bigint) => `G$ ${Number(formatEther(wei)).toLocaleString('en-US', { maximumFractionDigits: 2 })}`

export function refundText(p: RefundedPayment): { title: string; detail: string } {
  const credit = p.source === 'credit' ? p.amountWei : p.creditWei
  const airtime = p.airtimeCreditWei < credit ? p.airtimeCreditWei : credit
  const general = credit - airtime
  const wallet = p.amountWei - credit
  const parts: string[] = []
  if (airtime > 0n) parts.push(`Your free airtime (${gd(airtime)}) is back in your Airtime jar in Jara, not your wallet.`)
  if (general > 0n) parts.push(`${gd(general)} is back in your Jara credit, not your wallet. You can spend it in Jara.`)
  if (wallet > 0n) {
    const short = p.refundAddress ? ` (${p.refundAddress.slice(0, 6)}…${p.refundAddress.slice(-4)})` : ''
    parts.push(`${gd(wallet)} is back in ${p.source === 'jar' ? 'your Jara wallet' : 'the wallet you paid from'}${short}.`)
  }
  const places = [airtime > 0n && 'your Airtime jar', general > 0n && 'your Jara credit', wallet > 0n && (p.source === 'jar' ? 'your Jara wallet' : 'your wallet')].filter(Boolean)
  return { title: `Refunded ${gd(p.amountWei)} to ${places.join(', ').replace(/, ([^,]*)$/, ' and $1')}`, detail: parts.join(' ') }
}

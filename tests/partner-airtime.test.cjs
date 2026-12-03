/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { createHash, randomBytes } = require('node:crypto')
const { parseEther } = require('viem')
const directory = mkdtempSync(path.join(tmpdir(), 'jara-partner-'))
const KEY = 'gb_test_partner_key'
Object.assign(process.env, {
  DATABASE_URL: `file:${directory}/test.db`, CHAIN_MODE: 'mock', TOPUP_PROVIDER: 'mock', DEMO_BILLS: 'true', GD_NGN_RATE: '1', PRICE_SPREAD_BPS: '0',
  TREASURY_PRIVATE_KEY: `0x${'1'.repeat(64)}`,
  PARTNER_KEYS: `goodbuild:${createHash('sha256').update(KEY).digest('hex')},bad-entry`,
  PARTNER_DAILY_NGN: '1000',
})
const { run } = require('../src/lib/db.ts')
const chain = require('../src/lib/chain.ts')
const partner = require('../src/lib/partner-airtime.ts')
const { getProviderByName } = require('../src/lib/providers/index.ts')
const provider = getProviderByName('mock')
const PAYER = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'

/** A G$ transfer from `from` to `to`, recorded the way mock-mode transfers are. */
async function transfer(from, to, wei) {
  const hash = `0x${randomBytes(32).toString('hex')}`
  await run("INSERT INTO chain_transactions(id, sender, intent, raw, hash, status, created_at) VALUES (?, ?, ?, '', ?, 'confirmed', ?)",
    [`test:${hash}`, from.toLowerCase(), JSON.stringify({ from, to, amount: String(wei) }), hash, Date.now()])
  return hash
}
const quote = (over = {}) => partner.quotePartnerAirtime('goodbuild', { phone: '08031234567', network: 'mtn', amountNgn: 100, payer: PAYER, ...over })
const status = async (id) => (await run('SELECT status FROM partner_orders WHERE id = ?', [id])).rows[0].status

test('partner keys: only a listed key, compared by hash', () => {
  assert.equal(partner.partnerForKey(KEY), 'goodbuild')
  assert.equal(partner.partnerForKey('wrong'), null)
  assert.equal(partner.partnerForKey(''), null)
  const req = (h) => new Request('http://x', { headers: h ? { authorization: h } : {} })
  assert.equal(partner.partnerFromRequest(req(`Bearer ${KEY}`)), 'goodbuild')
  assert.equal(partner.partnerFromRequest(req(KEY)), null)
})

test('quote prices it in G$, fixes the payer and checks the input', async () => {
  const o = await quote()
  assert.equal(o.status, 'quoted')
  assert.equal(o.quoteWei, String(parseEther('100')))
  assert.equal(o.treasury, chain.treasuryAddress())
  assert.ok(o.expiresAt > Date.now())
  await assert.rejects(quote({ amountNgn: 20 }), /starts from ₦50/)
  await assert.rejects(quote({ phone: '123' }), /phone number/)
  await assert.rejects(quote({ payer: 'nope' }), /paying wallet/)
})

test('a matching payment delivers the airtime once, and the hash cannot pay twice', async () => {
  const o = await quote()
  const hash = await transfer(PAYER, o.treasury, BigInt(o.quoteWei))
  const sent = []
  const original = provider.buyAirtime
  provider.buyAirtime = async (args) => { sent.push(args.reference); return original.call(provider, args) }
  try {
    const done = await partner.confirmPartnerAirtime('goodbuild', o.id, hash)
    assert.equal(done.status, 'done')
    assert.equal((await partner.confirmPartnerAirtime('goodbuild', o.id, hash)).status, 'done') // repeat is safe
  } finally { provider.buyAirtime = original }
  assert.equal(sent.length, 1)
  const other = await quote()
  await assert.rejects(partner.confirmPartnerAirtime('goodbuild', other.id, hash), /already paid another order/)
  await assert.rejects(partner.confirmPartnerAirtime('goodbuild', o.id, await transfer(PAYER, o.treasury, 1n)), /already paid with another/)
})

test('wrong payer, short amount or another partner are refused and nothing is bought', async () => {
  const o = await quote()
  await assert.rejects(partner.confirmPartnerAirtime('goodbuild', o.id, await transfer(OTHER, o.treasury, BigInt(o.quoteWei))), /did not send/)
  await assert.rejects(partner.confirmPartnerAirtime('goodbuild', o.id, await transfer(PAYER, o.treasury, BigInt(o.quoteWei) - 1n)), /did not send/)
  await assert.rejects(partner.confirmPartnerAirtime('someone-else', o.id, await transfer(PAYER, o.treasury, BigInt(o.quoteWei))), /No such order/)
  await assert.rejects(partner.confirmPartnerAirtime('goodbuild', o.id, `0x${'ab'.repeat(32)}`), /not on Celo yet/)
  assert.equal(await status(o.id), 'quoted')
})

test('a provider failure refunds the G$ to the paying wallet, once', async () => {
  const o = await quote({ phone: '08000000000' })
  const hash = await transfer(PAYER, o.treasury, BigInt(o.quoteWei))
  const before = await chain.gdBalance(PAYER)
  const result = await partner.confirmPartnerAirtime('goodbuild', o.id, hash)
  assert.equal(result.status, 'refunded')
  assert.ok(result.refundHash)
  await partner.settlePartnerOrders()
  assert.equal(await chain.gdBalance(PAYER), before + BigInt(o.quoteWei))
})

test('a provider error stays pending: no resend, no refund, and the cron resumes it', async () => {
  const o = await quote({ amountNgn: 50 })
  const hash = await transfer(PAYER, o.treasury, BigInt(o.quoteWei))
  const original = provider.buyAirtime
  provider.buyAirtime = async () => { throw new Error('timeout') }
  try { assert.equal((await partner.confirmPartnerAirtime('goodbuild', o.id, hash)).status, 'submitted') } finally { provider.buyAirtime = original }
  const getStatus = provider.getStatus
  provider.getStatus = async (reference) => ({ state: 'success', reference })
  try { await partner.settlePartnerOrders() } finally { provider.getStatus = getStatus }
  assert.equal(await status(o.id), 'done')
})

test('a payment after the quote expired is refunded, not delivered', async () => {
  const o = await quote({ amountNgn: 50 })
  await run('UPDATE partner_orders SET expires_at = ? WHERE id = ?', [Date.now() - 1000, o.id])
  const result = await partner.confirmPartnerAirtime('goodbuild', o.id, await transfer(PAYER, o.treasury, BigInt(o.quoteWei)))
  assert.equal(result.status, 'refunded')
})

test('the partner daily naira limit holds', async () => {
  await assert.rejects(quote({ amountNgn: 1000 }), /limit is reached/)
})

test('the status view masks the phone number', async () => {
  const view = partner.publicOrder(await quote({ amountNgn: 50 }).catch(() => null) ?? (await partner.getPartnerOrder('goodbuild', (await run('SELECT id FROM partner_orders LIMIT 1')).rows[0].id)))
  assert.match(view.phone, /^0\d{3}•••\d{3}$/)
  assert.equal(view.gdWei.length > 0, true)
})

/* eslint-disable @typescript-eslint/no-require-imports */
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { parseEther } = require('viem')
const directory = mkdtempSync(path.join(tmpdir(), 'jara-partner-tele-'))
Object.assign(process.env, {
  DATABASE_URL: `file:${directory}/test.db`, CHAIN_MODE: 'mock', TOPUP_PROVIDER: 'mock', DEMO_BILLS: 'true', GD_NGN_RATE: '1', PRICE_SPREAD_BPS: '0',
  TREASURY_PRIVATE_KEY: `0x${'1'.repeat(64)}`,
})
const { db, run } = require('../src/lib/db.ts')
const chain = require('../src/lib/chain.ts')
const partner = require('../src/lib/partner-airtime.ts')
const users = require('../src/lib/users.ts')
const { partnerEntries } = require('../src/lib/telemetry.ts')

const VERIFIED = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const ROOT = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const UNVERIFIED = '0xcccccccccccccccccccccccccccccccccccccccc'
const JARA_USER = '0xdddddddddddddddddddddddddddddddddddddddd'
const roots = { [VERIFIED.toLowerCase()]: ROOT, [JARA_USER.toLowerCase()]: JARA_USER }
const rootOf = async (a) => roots[a.toLowerCase()] ?? null

async function buy(payer, amountNgn = 100) {
  const o = await partner.quotePartnerAirtime('goodbuild', { phone: '08031234567', network: 'mtn', amountNgn, payer })
  const hash = `0x${randomBytes(32).toString('hex')}`
  await run("INSERT INTO chain_transactions(id, sender, intent, raw, hash, status, created_at) VALUES (?, ?, ?, '', ?, 'confirmed', ?)",
    [`test:${hash}`, payer.toLowerCase(), JSON.stringify({ from: payer, to: chain.treasuryAddress(), amount: o.quoteWei }), hash, Date.now()])
  const done = await partner.confirmPartnerAirtime('goodbuild', o.id, hash)
  assert.equal(done.status, 'done')
  return done
}
const markSent = (entries) => Promise.all(entries.map((x) => run('INSERT INTO telemetry_sent (id, tx_hash, sent_at) VALUES (?, ?, ?)', [x.id, '0xtest', Date.now()])))
const short = (entries) => entries.map((x) => ({ id: x.id.split(':')[0], user: x.entry.user, kind: x.entry.kind, gd: Number(x.entry.amount / 10n ** 18n) }))

test('partner airtime is logged on-chain as a bill paid by the buyer, and a verified buyer counts once as a user', async () => {
  await buy(VERIFIED, 100)
  await buy(VERIFIED, 200)
  await buy(UNVERIFIED, 50)
  // Quoted but never paid: nothing to log.
  await partner.quotePartnerAirtime('goodbuild', { phone: '08031234567', network: 'mtn', amountNgn: 70, payer: UNVERIFIED })

  const first = await partnerEntries(50, false, rootOf)
  assert.deepEqual(short(first), [
    { id: 'partner-join', user: ROOT.toLowerCase(), kind: 0, gd: 0 },
    { id: 'partner', user: ROOT.toLowerCase(), kind: 4, gd: 100 },
    { id: 'partner', user: ROOT.toLowerCase(), kind: 4, gd: 200 },
    // Not GoodDollar-verified: the purchase still counts toward volume, but not as a user.
    { id: 'partner', user: UNVERIFIED.toLowerCase(), kind: 4, gd: 50 },
  ])
  assert.equal(first[1].entry.amount, parseEther('100'))

  // Once sent, nothing repeats; a later purchase by the same buyer is logged without a second join.
  await markSent(first)
  assert.deepEqual(await partnerEntries(50, false, rootOf), [])
  await buy(VERIFIED, 60)
  assert.deepEqual(short(await partnerEntries(50, false, rootOf)), [{ id: 'partner', user: ROOT.toLowerCase(), kind: 4, gd: 60 }])
})

test('a buyer who already has a Jara account is not added as a new user again', async () => {
  const u = await users.createUser({ name: 'Ada' })
  await users.updateUser(u.id, { connected: true, rootAddress: JARA_USER })
  await buy(JARA_USER, 80)
  const got = short(await partnerEntries(50, false, rootOf)).filter((x) => x.user === JARA_USER.toLowerCase())
  assert.deepEqual(got, [{ id: 'partner', user: JARA_USER.toLowerCase(), kind: 4, gd: 80 }])
})

test('if the identity check fails, the order waits for the next run', async () => {
  await run("DELETE FROM partner_orders WHERE status = 'done' AND id NOT IN (SELECT substr(id, 9) FROM telemetry_sent WHERE id LIKE 'partner:%')")
  await buy(UNVERIFIED, 90)
  assert.deepEqual(await partnerEntries(50, false, async () => { throw new Error('rpc down') }), [])
  assert.equal((await partnerEntries(50, false, rootOf)).length, 1)
})

after(async () => { ;(await db()).close(); rmSync(directory, { recursive: true, force: true }) })

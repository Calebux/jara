/* eslint-disable @typescript-eslint/no-require-imports */
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { parseEther } = require('viem')
const directory = mkdtempSync(path.join(tmpdir(), 'jara-refund-text-'))
Object.assign(process.env, { DATABASE_URL: `file:${directory}/test.db`, CHAIN_MODE: 'mock', TOPUP_PROVIDER: 'mock', DEMO_BILLS: 'true', GD_NGN_RATE: '1', PRICE_SPREAD_BPS: '0', TREASURY_PRIVATE_KEY: `0x${'1'.repeat(64)}` })
const { db, run, atomic } = require('../src/lib/db.ts')
const users = require('../src/lib/users.ts')
const chain = require('../src/lib/chain.ts')
const credit = require('../src/lib/credit.ts')
const bills = require('../src/lib/bills.ts')
const { getProviderByName } = require('../src/lib/providers/index.ts')
const { refundText, readRefund } = require('../src/lib/refund-text.ts')
const provider = getProviderByName('mock')
const wei = (n) => parseEther(String(n))
const WALLET = '0x737F20562D6929Bc3980F294d5b3Fa80E1F8Bbb8'
const text = (row, amount) => refundText(readRefund(row, wei(amount)))

after(() => { db().close?.(); rmSync(directory, { recursive: true, force: true }) })

test('a refund says where each part went', () => {
  const free = text({ source: 'credit', credit_wei: String(wei('666.666667')), airtime_credit_wei: String(wei('666.666667')), refund_address: '' }, '666.666667')
  assert.equal(free.title, 'Refunded G$ 666.67 to your Airtime jar')
  assert.equal(free.detail, 'Your free airtime (G$ 666.67) is back in your Airtime jar in Jara, not your wallet.')

  const own = text({ source: 'wallet', credit_wei: '0', airtime_credit_wei: '0', refund_address: WALLET }, 6800)
  assert.equal(own.title, 'Refunded G$ 6,800 to your wallet')
  assert.equal(own.detail, 'G$ 6,800 is back in the wallet you paid from (0x737F…Bbb8).')

  const mixed = text({ source: 'wallet', credit_wei: String(wei(300)), airtime_credit_wei: String(wei(100)), refund_address: WALLET }, 1000)
  assert.equal(mixed.title, 'Refunded G$ 1,000 to your Airtime jar, your Jara credit and your wallet')
  assert.match(mixed.detail, /free airtime \(G\$ 100\).*G\$ 200 is back in your Jara credit.*G\$ 700 is back in the wallet/)

  // Credit payments from before the two kinds were split have no credit_wei: all of it is Jara credit.
  assert.equal(text({ source: 'credit', credit_wei: '0', airtime_credit_wei: '0' }, 50).title, 'Refunded G$ 50 to your Jara credit')
})

test('free airtime that fails is reported in the Airtime jar, in the reply and the activity', async () => {
  let user = await users.createUser()
  await users.updateUser(user.id, { connected: true, rootAddress: `0x${createHash('sha256').update(user.id).digest('hex').slice(0, 40)}` })
  user = await users.getUserById(user.id)
  await atomic((tx) => credit.addCredit(tx, { id: `free:${user.id}`, userId: user.id, amountWei: wei(150), reason: 'test', pool: 'airtime' }))
  const prepared = await bills.prepareBill(user, { kind: 'airtime', amountNgn: 100, network: 'mtn', phone: '08031234567', id: 'free-fail' })
  const original = provider.buyAirtime
  provider.buyAirtime = async ({ reference }) => ({ state: 'failed', reference, message: 'declined' })
  let result
  try { result = await bills.payBill(user, prepared.action) } finally { provider.buyAirtime = original }
  assert.equal(result.message, 'The bill was declined. Your free airtime (G$ 100) is back in your Airtime jar in Jara, not your wallet.')
  assert.equal(result.explorerUrl, undefined)
  assert.equal(await credit.creditWei(user.id, undefined, 'airtime'), wei(150))
  const rows = (await run("SELECT type, title, detail FROM activity WHERE user_id = ? AND type IN ('pay', 'refund') ORDER BY type", [user.id])).rows
  assert.match(String(rows[0].detail), /Airtime jar/)
  assert.equal(rows[1].title, 'Refunded G$ 100 to your Airtime jar')
})

test('a wallet refund links to its own transaction, not the original payment', async () => {
  let user = await users.createUser()
  await users.updateUser(user.id, { connected: true, rootAddress: `0x${createHash('sha256').update(user.id).digest('hex').slice(0, 40)}` })
  user = await users.getUserById(user.id)
  await chain.mockDeposit(user.agentAddress, wei(1000))
  await run('UPDATE jars SET target_ngn = 0 WHERE user_id = ?', [user.id])
  const prepared = await bills.prepareBill(user, { kind: 'airtime', amountNgn: 100, network: 'mtn', phone: '08031234567', id: 'link' })
  const REFUND = `0x${'ab'.repeat(32)}`
  const names = ['sendGdFromTreasury', 'gdBalance', 'gdAllowance', 'whitelistedRoot']
  const originals = Object.fromEntries(names.map((n) => [n, chain[n]]))
  const original = provider.buyAirtime
  // Paid on the simulated chain; the refund then runs as it does live, with the chain calls stubbed.
  provider.buyAirtime = async ({ reference }) => {
    process.env.CHAIN_MODE = 'celo'
    Object.assign(chain, { sendGdFromTreasury: async () => REFUND, gdBalance: async () => wei(1000), gdAllowance: async () => 0n, whitelistedRoot: async (a) => a })
    return { state: 'failed', reference, message: 'declined' }
  }
  let result
  try { result = await bills.payBill(user, prepared.action) } finally { process.env.CHAIN_MODE = 'mock'; Object.assign(chain, originals); provider.buyAirtime = original }
  assert.equal(result.explorerUrl, `https://celoscan.io/tx/${REFUND}`)
  assert.equal((await run("SELECT tx_hash FROM activity WHERE user_id = ? AND type = 'refund'", [user.id])).rows[0].tx_hash, REFUND)
})

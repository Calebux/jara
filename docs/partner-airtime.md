# Partner airtime API

Lets a partner app sell Nigerian airtime that its users pay for with G$ from their **own wallet**, without
creating a Jara account. First partner: GoodBuild (goodbuildit.xyz), for the cash-out sheet of its 28-day build.

Code: `src/lib/partner-airtime.ts` (all logic), `src/app/api/partner/airtime/{quote,confirm,[id]}/route.ts`
(HTTP), `src/lib/db.ts` (`partner_orders` table), `src/app/api/cron/auto-pay/route.ts` (resumes orders every
minute), `tests/partner-airtime.test.cjs`.

## Turn it on
1. Make a key for the partner and send it to them privately: `KEY=$(openssl rand -hex 32)`.
2. Add `PARTNER_KEYS=goodbuild:<printf %s "$KEY" | shasum -a 256>` to `.env.production.local`. Several partners: comma-separated.
3. Optional: `PARTNER_DAILY_NGN` (default ₦200,000 across all of a partner's orders per Lagos day).
4. Restart. With `PARTNER_KEYS` empty, every partner call returns 401.

It uses the same bill provider, money mode and `MAX_BILL_NGN` as every Jara bill. If bills are off
(`billPurchaseProblem`), quotes return 503 and paid orders are refunded.

## Flow
All calls send `Authorization: Bearer <partner key>`, server to server (never from a browser).

1. `POST /api/partner/airtime/quote` with `{ "phone": "08031234567", "network": "mtn" (optional, detected), "amountNgn": 500, "payer": "0x…" }`
   → `201 { id, status: "quoted", gd, gdWei, payTo, token, payer, expiresAt, … }`. The quote lasts 15 minutes.
2. The person's wallet (`payer`) transfers exactly `gdWei` of G$ (`token`) to `payTo` (Jara's treasury).
3. `POST /api/partner/airtime/confirm` with `{ "id", "txHash" }`. Jara reads that transaction on Celo and checks:
   it succeeded, it holds G$ `Transfer` events from `payer` to the treasury adding up to at least `gdWei`, and the hash
   has not paid any other order (unique column). Then it buys the airtime. Safe to repeat with the same hash.
   `409` "not on Celo yet" means retry in a few seconds.
4. `GET /api/partner/airtime/:id` for the status: `quoted → paid → submitted → done`, or `refund_pending → refunded`, or `expired` (never paid).

## Safety (same rules as `payBill` in `src/lib/bills.ts`)
- The provider reference is saved before the purchase is sent. A provider error or timeout stays `submitted`
  and is re-checked by reference; Jara never buys twice and never guesses a refund. `not_found` is left for an operator.
- Only a provider's confirmed failure, a payment that arrived after the quote expired, or bills being switched off
  refunds the G$, always to the paying wallet, through `sendGdFromTreasury` with the durable id `partner-refund:<order id>`.
- Keys are compared by SHA-256 with `timingSafeEqual`; per-partner rate limits (quote/confirm 120, status 600 per 10 min);
  per-partner daily naira cap; the order binds the paying wallet at quote time; phone numbers are masked in responses.
- Jara never holds the partner user's keys and never pulls funds: the person sends the G$ themselves.

## Not done
Data bundles and electricity (the same pattern fits: add `kind` and a plan code), and webhooks back to the partner
(partners poll the status route for now).

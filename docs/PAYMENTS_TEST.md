# Testing payments (Razorpay test mode)

No real money moves in test mode. Facts about Razorpay below were checked against its documentation
on 5 December 2026; check again before relying on them.

## How a payment works

1. The client presses **Pay**. The API works out the amount from the booking and creates a Razorpay
   order. The browser sends no amount.
2. Razorpay Checkout takes the payment.
3. Razorpay calls `POST /webhooks/razorpay`. **Only this (or the reconcile job) confirms a booking.**
4. The browser polls the booking for up to 60 seconds. `POST /payments/verify` only checks the
   checkout signature and reports the current status.

| Situation | What happens |
|---|---|
| Paid in time | Booking confirmed, date booked, payout recorded as `held`, contacts unlocked, both notified |
| Paid after cancellation or after the window closed | Full refund started, both notified |
| A second payment on the same order | That payment is refunded; the booking is unaffected |
| Wrong amount or currency | Payment marked flagged, booking **not** confirmed, admins alerted |
| Attempt fails | Booking keeps waiting, client notified, same order can be retried |

**Flagged payments need a person.** The money is held by Razorpay and the booking is not cancelled
automatically. Refund it from the Razorpay Dashboard; the `refund.processed` webhook records it, and
the next job run cancels the unpaid booking once its window has passed. Alerts appear as in-app
notifications for `ADMIN_USER_IDS`, in the `auditLogs` collection and in the API logs.

## Setup

### 1. Keys

In the Razorpay Dashboard, in **Test Mode**, generate an API key pair. The key id starts with
`rzp_test_`. Put these in `server/.env` or the root `.env` (never commit them):

```
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=<a long random string you choose, e.g. openssl rand -hex 32>
```

The API also needs `MONGODB_URI` pointing at a **replica set** (an Atlas free cluster is one;
transactions don't work on a standalone `mongod`) and the two Clerk server keys.

The web app starts in demo mode during development, and the demo never takes payments. Set:

```
VITE_APP_MODE=production
VITE_API_BASE_URL=http://localhost:4000
VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
VITE_PAYMENTS_ENABLED=true
VITE_RAZORPAY_KEY_ID=rzp_test_...
```

### 2. Capture setting

In the Dashboard, under **Account & Settings → Payments Capture**, keep **automatic capture** on
(Razorpay's default). With manual capture a payment stays `authorized`, no `payment.captured` event
arrives, and Razorpay eventually refunds it.
([capture settings](https://razorpay.com/docs/payments/payments/capture-settings.md))

### 3. Run

```bash
cd server && npm run sync:indexes && npm run dev   # API on :4000
npm run dev                                        # web on :3000, from the repo root
```

### 4. Tunnel to your machine

Razorpay can't call `localhost`, and it blocks several tunnel and request-catcher hosts, including
`ngrok.io` and `loca.lt`. Its documentation suggests
[zrok](https://netfoundry.io/docs/zrok/get-started/).
([webhook validation page](https://razorpay.com/docs/webhooks/validate-test.md))

A Cloudflare quick tunnel needs no account:

```bash
cloudflared tunnel --url http://localhost:4000
```

Razorpay's block list doesn't mention `trycloudflare.com` or ngrok's newer `ngrok-free.app`
domains, but we haven't tried saving either. If the Dashboard rejects the URL, use zrok.

### 5. Add the webhook

With the Dashboard in Test Mode: **Account & Settings → Webhooks → + Add New Webhook**.
([setup page](https://razorpay.com/docs/webhooks/setup-edit-payments.md))

- URL: `https://<tunnel-host>/webhooks/razorpay`
- Secret: the same value as `RAZORPAY_WEBHOOK_SECRET`
- Alert email: yours
- Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`
- If asked for an OTP in test mode, Razorpay's documented default is `754081`

## Manual test

You need two accounts: an artist with a published profile, and a client.

1. As the client, send the artist an enquiry. As the artist, reply with an offer. As the client,
   accept it. The booking is now **Awaiting payment**.
2. As the client, open the booking and press **Pay**.
3. Pay with test details ([test cards and UPI](https://razorpay.com/docs/payments/payments/test-card-upi-details.md)):
   - UPI: `success@razorpay` succeeds, `failure@razorpay` fails
   - Visa debit `4100 2800 0000 1007`, Mastercard `5555 5100 0008 1006`, RuPay
     `6527 6589 0000 1005`; any CVV, any future expiry; an OTP of 4–10 digits succeeds, fewer fails
4. Expect "Confirming your payment…", then the booking turns **Confirmed**.
5. Check that it was the webhook: the API log has `"provider":"razorpay"` with
   `"eventType":"payment.captured"` (or `order.paid`) and `"outcome":"success"`.
6. As the artist, the booking shows **Client has paid — booking confirmed** and the client's contact
   details.

Also worth trying:

- **Missed webhook:** stop the tunnel, pay another booking, wait 10 minutes, then
  `curl -X POST -H "x-cron-secret: $CRON_SECRET" http://localhost:4000/internal/jobs/run`.
  The summary shows `"paymentsReconciled":1`.
- **Late payment:** open Checkout, cancel the booking in another tab, then finish paying. The
  booking stays cancelled and a refund appears in the Dashboard.
- **Failed attempt:** use `failure@razorpay`, then retry with `success@razorpay`.

## Delivery, retries and reconciliation

From Razorpay's [FAQ](https://razorpay.com/docs/webhooks/faqs.md) and
[best practices](https://razorpay.com/docs/webhooks/best-practices.md):

- Delivery is **at least once** and **not ordered**. Repeats carry the same `x-razorpay-event-id`.
- A reply must be 2xx within about **5 seconds**.
- Failed deliveries are retried with exponential backoff for **24 hours** from when the event was
  created. If they keep failing, **the webhook is disabled** and has to be re-enabled by hand.
- A missed event under 15 days old can be replayed by asking Razorpay support.

What the API does:

- It checks `x-razorpay-signature` (HMAC-SHA256 of the raw body with the webhook secret).
- It records the event id and applies the change in one transaction, then answers 200.
- If that transaction fails it **still answers 200**, so Razorpay will not retry. Nothing is stored,
  the event id is logged, and the reconcile job recovers it.
- The job runs first in each job run. It checks orders that have waited over 10 minutes, and any
  order on a booking about to be cancelled for non-payment, for up to 7 days, 25 per run. It also
  sends refunds that couldn't be sent and checks on pending ones.
- So **the [scheduled jobs](CRON_SETUP.md) must be running**. A refund made by hand in the Dashboard
  whose webhook is lost is the one case the job doesn't catch.

On Render's free plan a sleeping service can take longer than 5 seconds to answer. Keep it warm as
described in [CRON_SETUP.md](CRON_SETUP.md).

## API calls used

| Call | Notes |
|---|---|
| `POST /v1/orders` | `receipt` is the booking id (max 40 characters). A repeat is documented as rejected; the API then looks the order up with `GET /v1/orders?receipt=` ([create](https://razorpay.com/docs/api/orders/create.md)) |
| `GET /v1/orders/{id}/payments` | Used by reconciliation ([page](https://razorpay.com/docs/api/orders/fetch-payments.md)) |
| `POST /v1/payments/{id}/refund` | Sent with `X-Refund-Idempotency` set to our refund record's id. Called directly because the Node SDK drops custom headers ([page](https://razorpay.com/docs/api/refunds/create-normal.md)) |
| `GET /v1/refunds/{id}` | Through the SDK |
| `checkout.js` | `https://checkout.razorpay.com/v1/checkout.js` ([steps](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps.md)) |

Razorpay's pages disagree on how long a late authorisation can arrive (3 days on one, 5 on another).
Reconciliation gives up after 7.

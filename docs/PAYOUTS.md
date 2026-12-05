# Artist payouts

> **Tax and GST treatment of commission: confirm with your CA before launch.**
> This includes GST on Cultgig's commission, TDS/TCS obligations for a marketplace, and what an
> invoice must show. The in-app "Commission statement" shows the split only and says it is not a tax
> invoice.

## How a payout moves

| Status | Meaning |
| --- | --- |
| `held` | Client's payment captured |
| `releasable` | Booking completed, `PAYOUT_HOLD_HOURS` (24) passed, no open dispute |
| `pending_manual` | Manual mode: waiting for an admin to pay |
| `released` | Route mode: hold lifted, Razorpay is settling it |
| `paid` | UTR entered by an admin, or Route reports the transfer settled |
| `failed` | Razorpay reported the transfer failed; an admin retries it |
| `reversed` | The client was refunded |

A dispute (booking `disputed`, or an open report from the client) stops release, reveal and
mark-paid. The job runner (`docs/CRON_SETUP.md`) does the releasing, so payouts move only while it
runs.

## Environment

| Variable | Value |
| --- | --- |
| `PAYOUT_MODE` | `manual` (default) or `route`. Applies to new payouts; each keeps the mode it was created with |
| `PAYOUT_DATA_KEY` | 32 bytes: `openssl rand -hex 32`. Without it, artists can't save a payout method |
| `ADMIN_USER_IDS` | Clerk user ids allowed to run the admin actions |

Back up `PAYOUT_DATA_KEY` somewhere other than the database. If it is lost or changed, saved payout
methods can't be read and every artist has to enter theirs again. There is no key rotation yet.

Run `npm run db:sync-indexes` in `server/` after deploying: new indexes include the unique one on
`payoutMethods.userId`.

## Manual mode

1. The artist saves a UPI ID or bank account (Settings → Payout). It is stored with AES-256-GCM;
   only a mask goes back to the browser. Without one the payout stays `releasable` and the artist is
   asked once.
2. The payout becomes `pending_manual`.
3. An admin lists the queue, reveals the details (audit-logged each time), pays by UPI or bank, and
   marks it paid with the UTR. The artist is told the UTR and date.

The admin screen is not built yet. These are `POST /api/rpc` actions for a signed-in admin:
`listPayoutQueue`, `revealPayoutMethod {payoutId}`, `markPayoutPaid {payoutId, utr}`,
`retryPayout {payoutId}`.

## Route mode

Onboarding happens in the Razorpay Dashboard, so Cultgig never receives PAN or bank numbers. We keep
only the linked account id and a status on the artist profile.

1. The artist presses **Start payout set-up**. Admins get a notification;
   `listPayoutSetupRequests` shows the artist's name and email.
2. Add them in the Dashboard under Route → Accounts → **+ Add Account** and complete the KYC form.
3. Record it: `setLinkedAccount {artistUserId, accountId: "acc_…", status: "activated"}` (or
   `needs_clarification` / `rejected`). The status is not synced from Razorpay automatically.
   New linked accounts have a 24-hour cooling period.
4. On capture a transfer is created with `on_hold: true`; on release the hold is lifted. With no
   activated account the payout stays `releasable`, the artist is asked to finish set-up, and it is
   retried daily.
5. A full refund or a dispute reverses the transfer.

Webhooks to enable, on the same URL and secret as payments: `transfer.processed`,
`transfer.failed`. Settlement to the bank is found by polling the transfer.

### Before turning Route on

- Route has to be enabled on your Razorpay account. Razorpay's pages also describe an eligibility
  rule from September 2025 (domestic turnover above ₹40 lakh, or exports above ₹5 lakh). Ask
  Razorpay whether you qualify.
- Nothing here has run against real Razorpay. It is tested against a fake.
- Not stated in the pages we read, so confirm with Razorpay support:
  - whether a **new transfer can be made on a payment after a reversal** (needed when a dispute ends
    in the artist's favour; if refused, the payout is retried daily and admins are alerted);
  - whether transfers work with test keys, and any time limit for creating one after capture;
  - how long a transfer can stay on hold;
  - whether `transfer.processed` and settlement status behave as assumed for held transfers.
- A partial refund does not change the payout. Admins are alerted and must decide by hand.

Pages used (December 2026): `razorpay.com/docs/payments/route/` (linked accounts, transfers,
reversal, FAQs), `razorpay.com/docs/api/payments/route/` (create transfers from payments, modify
settlement hold, fetch transfers, reverse a transfer) and `razorpay.com/docs/webhooks/route/`.

# Runbook: week 1

`<web>` is the site, `<api>` the API. Staff pages open only for Clerk user ids in `ADMIN_USER_IDS`;
there is no link to them, so type the address. Database queries run in `mongosh` or Atlas, on the
`MONGODB_DB` database.

## Every morning (about 15 minutes)

### 1. Is it up, and did the jobs run?

```bash
curl -s <api>/health
curl -s -H "x-cron-secret: $CRON_SECRET" <api>/health/deep
```

`/health/deep` should answer `"ok":true` with an empty `warnings` list. Then open `<web>/admin`:
the last job run should be under 10 minutes old with no `failed` step. If it is older, run the jobs
by hand (below) and check cron-job.org, which switches a job off after repeated failures.

### 2. Email, database and media

On `<web>/admin`:

| Number | Free limit | Act when |
| --- | --- | --- |
| Emails today | 100 (the app stops at 90) | Over 80 |
| MongoDB data size | 512 MB | Over 400 MB |
| Cloudinary credits this month | 25 | Over 20. If credits are not shown, check the Cloudinary console |

Failed emails: `db.emailDeliveries.find({status:"failed"}).sort({createdAt:-1}).limit(20)`

### 3. Webhooks and money alerts

- Razorpay Dashboard → **Webhooks**: enabled, no failures. Razorpay disables a webhook after about
  24 hours of failures, and you must switch it back on.
- Clerk Dashboard → **Webhooks**: no failed deliveries.
- API logs: search for `Razorpay webhook handling failed` and `signature verification failed`. The
  API answers Razorpay "OK" even when handling fails, so the dashboard can look fine. The next job
  run recovers payments.
- Money that needs a person:

```js
db.auditLogs.find({action:"payment.alert"}).sort({_id:-1}).limit(20)
db.payments.find({flagReason:{$gt:""}})
db.refunds.find({status:{$ne:"processed"}})
db.payouts.find({status:"failed"})
```

### 4. Bookings waiting for payment

```js
db.bookings.find(
  {status:"awaiting_payment"},
  {eventDate:1, paymentStatus:1, awaitingPaymentUntil:1}
).sort({awaitingPaymentUntil:1})
```

A client has 48 hours. One past `awaitingPaymentUntil` should be cancelled by the next job run; if it
is still there, the jobs are not working. `paymentStatus: "pending"` for more than a few minutes
means checkout was started: look the order up in Razorpay.

### 5. Disputes, reports and queues

| Page | What to do |
| --- | --- |
| `<web>/admin/disputes` | Read both sides, then release, refund or split. The payout is frozen until you do |
| `<web>/admin/reports` | Reports and tattoo hygiene reviews |
| `<web>/admin/chats` | People repeatedly trying to share contact details |
| `<web>/admin/payouts` | Pay what is waiting (below) |

### 6. Back up

Take the daily `mongodump` ([LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md), C11).

## Run the jobs by hand

```bash
curl --fail -X POST -H "x-cron-secret: $CRON_SECRET" <api>/internal/jobs/run
```

It is safe to repeat. The reply counts what each step did; `"failed"` means look in the API logs.
`{"skipped":true}` means a run is already going. The reply is HTTP 200 even when a step fails, so
read it. More in [CRON_SETUP.md](CRON_SETUP.md).

## Pay a manual payout

A payout appears 24 hours after completion, once the artist has saved a UPI ID or bank account and
no dispute or report is open.

1. Open `<web>/admin/payouts`.
2. Press **Reveal (recorded)**. This is logged against your name.
3. Check the name and amount, then pay by UPI or bank transfer **once**.
4. Enter the UTR and press **Mark paid**. The artist is told.

If the page refuses because a dispute or refund is open, do not pay. If you paid but could not mark
it, do not pay again: keep the UTR and mark it when the page allows. Never copy payout details into
chat or a spreadsheet.

## Suspend an account

Check their open bookings and payouts first. Suspending does not cancel or refund anything.

**Hide an artist's profile.** `<web>/admin/artists` lists only profiles that are already paused or
suspended, with **Suspend** and **Restore**. For a published artist, get their id
(`db.users.findOne({email:"…"}, {_id:1})`), then, signed in to `<web>` as an admin, run this in the
browser console:

```js
await fetch("<api>/api/rpc", {
  method: "POST",
  headers: { Authorization: `Bearer ${await window.Clerk.session.getToken()}`, "Content-Type": "application/json" },
  body: JSON.stringify({ action: "adminSetArtistHold", input: { artistUserId: "<users _id>", action: "suspend" } }),
}).then((r) => r.json())
```

**Block the whole account** (artist or client): both steps, there is no screen for this.

1. `db.users.updateOne({email:"…"}, {$set:{status:"suspended"}})`
2. Clerk Dashboard → Users → that person → **Ban**. Without this they stay signed in.

To undo: set `status:"active"`, unban in Clerk, and restore the profile.

## Refund by hand

Use the app first. Cancelling a booking, or deciding a dispute, refunds automatically and keeps the
records right. Use the Razorpay Dashboard only when the app cannot: a flagged payment, a refund the
app reports as failed, or a goodwill amount.

1. Note the booking id. Find its payment: `db.payments.find({bookingId:ObjectId("…")})` gives
   `razorpayPaymentId`.
2. Razorpay Dashboard (check **Live** or **Test** mode) → Transactions → Payments → that payment →
   **Refund**. Enter the amount.
3. **There is no "mark as refunded" button.** Razorpay's `refund.processed` webhook records it in
   Cultgig. Check within a few minutes: `db.refunds.find({bookingId:ObjectId("…")})` shows
   `status: "processed"`.

What happens next depends on the amount:

| Refund | Cultgig does | You must still |
| --- | --- | --- |
| Full | Marks payment and booking refunded; reverses an unpaid payout | **The booking keeps its status.** If the event has not started, ask the client to cancel it, which frees the date. (An artist cancelling gets a strike.) If it has started, use a dispute |
| Part | Records it and alerts admins | The payout is **not** reduced, and no screen changes it. Decide what the artist is owed before marking it paid |

If the artist was already paid, the refund comes out of Cultgig's money.

**If the webhook never arrives,** the job runner does not catch a Dashboard refund. Fix the webhook,
then ask Razorpay support to replay the event (possible for 15 days). Do not edit payment records in
the database by hand.

## If something is badly wrong

Set `MAINTENANCE_MODE=true` on the API and restart. Reading still works; every change is refused,
including webhooks and jobs, so keep it short and then check both webhook dashboards.

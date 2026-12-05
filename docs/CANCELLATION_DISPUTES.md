# Cancellation, refunds, disputes and the staff area

## Cancellation

Allowed while `awaiting_payment`, or `confirmed` before the event starts. All cancellations go
through one action (`cancelBooking`); the artist's payout is cancelled in every case.

| Who cancels, when | Client gets back | Artist |
| --- | --- | --- |
| Client, 7 days or more before | Agreed amount (not the platform fee) | No payout |
| Client, 2 to 7 days before | Half the agreed amount | No payout |
| Client, under 2 days before | Nothing | No payout |
| Artist, any time | Everything paid, including the platform fee | No payout, 1 strike |

Three artist strikes within 90 days pause the profile and open a staff review. The artist can't
publish again until staff restore it. A strike applies even if the client hadn't paid yet.

**To decide before launch:** on a late client cancellation Cultgig keeps the unrefunded money and
the artist receives nothing. The published Refund and Cancellation policy (still a draft) does not
say so. Confirm the rule with your lawyer and write it into the policy.

## Disputes

Either side, from the start of work until 7 days after the event, with up to 5 evidence images each.
The booking becomes `disputed` and the payout is frozen. The other side can add their account.

| Staff decision | Booking | Client | Artist |
| --- | --- | --- | --- |
| Release | `completed` | Nothing | Normal payout, now |
| Refund | `cancelled` | Everything paid | No payout |
| Split | `completed` | The refund amount | The artist amount (at most the normal payout) |

In a split, whatever neither side receives stays with Cultgig. If the artist was already paid, a
split isn't offered and a refund comes out of Cultgig's money; recover it from the artist yourself.

## Staff area (`/admin`)

Add Clerk user ids to `ADMIN_USER_IDS`. The server refuses everyone else on every action. There is
no link to it in the app. Pages: quotas, payouts, disputes, reports (including tattoo profile
reviews), flagged chats, paused artists.

Every change is written to `auditLogs`, as are views of payout details, a dispute and flagged
messages. Staff can read private messages, including text as typed before masking, for disputed or
reported bookings and flagged accounts. **Say so in the privacy policy.** Typed originals are
deleted after 90 days.

Evidence images are stored on Cloudinary at unguessable but public URLs: anyone given a link can
open it.

## Refunds

Sent with Razorpay's `POST /v1/payments/:id/refund` and `X-Refund-Idempotency`. The minimum is ₹1.
A refund that can't be sent stays pending and the job runner retries it. Normal refunds fail for
payments older than 6 months.

## Deploying

Run `npm run sync:indexes` in `server/`. The new unique indexes are on `disputes.bookingId` and
`jobRuns.name`. Cancellations, refunds and disputes have not been run against real Razorpay.

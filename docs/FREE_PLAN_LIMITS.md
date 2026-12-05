# Living within the free plans

## Health

| Address | Who | What it does |
| --- | --- | --- |
| `GET /health` | Anyone | Says the server is up and whether maintenance mode is on. No database, no third party |
| `GET /health/deep` | `x-cron-secret` header | Pings MongoDB and Cloudinary; returns versions, uptime, current warnings and the busiest second of database operations. 503 if either ping fails |

Point an uptime monitor at `/health`. Use `/health/deep` for a less frequent check
(it calls Cloudinary's Admin API, which allows 500 requests an hour on Free).

## Budgets and warnings

Checked before each scheduled job run and when the staff quota page opens. Each warning is logged
(`quota` field) at most once an hour and listed on the quota page.

| Budget | Free limit | Warns when |
| --- | --- | --- |
| MongoDB `dataSize` | 512 MB | 80% |
| Emails a day (Resend) | 100; the app stops at 90 | 80 sent, and again when the app's cap is reached |
| Cloudinary credits a month | 25 | 20 used |
| Scheduled jobs | — | Last run more than 30 minutes ago |
| Database operations | 100 a second | More than 60 in a second (logged once a minute) |

The "jobs are late" warning is only logged when something runs the check. If the scheduler stops
and nobody visits, nothing is logged: monitor `/health/deep` and read its `warnings`.

**To verify**

- `// VERIFY` Cloudinary's documented `GET /usage` sample has no `credits` block. Check a real
  Free-plan response. If credits are missing, there is no credit warning and uploads are not
  refused in advance; check the Cloudinary console.
- `// VERIFY` Cloudinary does not document its reply when a quota is used up. The app treats 420,
  429, 5xx and messages mentioning quota, credits, bandwidth or limits as "uploads paused".
- Atlas may count indexes as well as data towards 512 MB; the quota page shows both.

## When something fails

| Failure | What people see |
| --- | --- |
| Cloudinary quota or outage | Uploads are disabled for 10 minutes with "add a link instead" (portfolio) or "try again later" (elsewhere). Existing media is untouched |
| Email cap reached | Notifications stay in the app; no email |
| MongoDB slow or away | 503 with `Retry-After: 30`; the app keeps what is on screen and shows a retry banner |
| Clerk down | Public pages work; a banner says sign-in is having trouble |
| Server asleep | "Waking up the server" banner after 3 seconds |

Requests time out after 65 seconds when the server may be cold and 20 seconds otherwise. Only
actions listed in `src/services/backend/rpcPolicy.ts` are retried, once.

## Maintenance mode

Set `MAINTENANCE_MODE=true` on the server and restart it. Every change is refused with 503
(`Retry-After: 300`), including payment checks, webhooks and scheduled jobs; reads keep working and
the app shows a banner.

- Razorpay and Clerk retry refused webhooks, but not for ever (Razorpay disables a webhook after
  about a day of failures). Keep windows short, then check both dashboards.
- Signing in for the very first time during maintenance still creates the account record.

## Caching

| What | Rule |
| --- | --- |
| Artist dashboard | 30 seconds per user, in memory; cleared by that user's writes and notifications |
| Snapshot | The app sends the last `snapshotVersion`; unchanged data is not sent again |
| Public profile, signed out | `GET /public/artists/:slug`: 60 seconds on the server and `Cache-Control: public, max-age=60`, then revalidated by `ETag`. A paused or edited profile can show for up to about two minutes |
| Cloudinary usage | 1 hour |

All of these are per server instance and are lost on restart.

## Analytics and errors (PostHog)

Nothing is sent unless the visitor accepts analytics. Autocapture and session recording are off.
The account id is the only identifier; page addresses are sent without their query string, and
email addresses and Indian mobile numbers are removed from error text.

Events: `signup_started`, `signup_completed`, `role_selected {role}`,
`onboarding_step_completed {step}`, `profile_published`, `portfolio_item_added {kind}`,
`service_created`, `gig_viewed`, `application_submitted`, `offer_sent`, `offer_accepted`,
`booking_confirmed`, `payout_setup_started`, `payout_received`, `review_received`.
The allowed properties are in `src/domain/analytics.ts`.

- `booking_confirmed`, `payout_received` and `review_received` happen away from the artist's
  browser. They are counted when the app first sees the notification (within 7 days), once per
  browser, so an artist using two devices can be counted twice.
- `signup_started` is sent only if analytics was accepted before the sign-up page opened.
- Errors: unhandled browser errors, plus every API response of 500 or above that the app receives,
  with its `requestId`. Failures of webhooks and jobs are only in the server logs.

# Launch checklist

Written 5 December 2026. Tick a box only after you have seen it work yourself.

**Do not launch yet.** Parts of the live product are not built (section A2), and nothing has been run
against real Razorpay.

## A. Built by Copilot

### A1. Tick after verifying

"Tested" below means automated tests against fakes or a local database, not your live services.

| ✓ | What | How to verify it yourself |
| --- | --- | --- |
| ☐ | Sign-up, sign-in, roles | [MANUAL_QA.md](MANUAL_QA.md) in production mode. Its "known limit" about onboarding is out of date |
| ☐ | Artist onboarding, publish rules, portfolio, services, availability | Onboard a test artist on staging, with a real photo upload |
| ☐ | Gig browsing and applications | Needs a gig in the database: posting one is not built (A2) |
| ☐ | Enquiries, offers, chat with contact masking | Two test accounts; send a phone number before payment and see it hidden |
| ☐ | Payments, webhooks, refunds, reconciliation | [PAYMENTS_TEST.md](PAYMENTS_TEST.md) |
| ☐ | Booking completion, auto-completion, reminders | `node scripts/smoke.mjs --help`, and the job log in [RUNBOOK.md](RUNBOOK.md) |
| ☐ | Payouts, manual mode | [PAYOUTS.md](PAYOUTS.md). Route mode has only run against a fake |
| ☐ | Cancellation, disputes, reviews, reports, blocking | [CANCELLATION_DISPUTES.md](CANCELLATION_DISPUTES.md) |
| ☐ | Staff area `/admin` | Sign in with an id listed in `ADMIN_USER_IDS`; another account must be refused |
| ☐ | In-app notifications and email | Gate C8 |
| ☐ | Limits and maintenance mode | [FREE_PLAN_LIMITS.md](FREE_PLAN_LIMITS.md) |
| ☐ | Tests and CI | The latest CI run on the pull request is green ([CONTRIBUTING.md](CONTRIBUTING.md)) |
| ☐ | API smoke test | It has run only against a local server with fake Clerk, Cloudinary and Razorpay. Its Clerk sign-in is **not** proven against real Clerk |

### A2. Not built: launch blockers

The live API answers "This marketplace action is not available yet" to these. Demo mode does them,
so demo mode is not proof.

| What a person sees | API action |
| --- | --- |
| A client **cannot post or edit a gig**, or change its status | `saveGig`, `setGigStatus` |
| A client cannot finish client onboarding | `saveClientOnboarding` |
| A client cannot shortlist or decline an application, or open its chat from the gig page | `setApplicationStatus`, `openApplicationConversation` |
| The support form fails | `createSupportTicket` |
| A client cannot save an artist | `toggleSavedArtist` |
| Profile visibility settings and deactivation requests fail | `updateSettings`, `requestDeactivation` |

Also check the old actions `saveArtistOnboarding` and `setUnavailableDates`, which are stubs too.

- [ ] Each row is built, or removed from the screens, or you have decided to launch without it.
      Without gig posting, the only way to book is a direct enquiry to an artist.
- [ ] Portfolio links starting `www.` (for example `https://www.youtube.com/…`) are rejected. Most
      people paste exactly that. Decide whether to allow them.

## B. Only you can do these

### Accounts, keys and secrets

- [ ] **Rotate the Cloudinary API key and secret.** They are in the git history
      ([SECURITY.md](SECURITY.md)).
- [ ] Rotate the Clerk secret key found in git history, and the Resend and PostHog keys that were
      bundled into browser builds ([_migration/SECRETS.md](_migration/SECRETS.md)).
- [ ] Change the MongoDB database password that was shared in a chat on 4 December 2026.
- [ ] Remove every secret held under a `VITE_` name from `.env` files and the web host. Redeploy.
- [ ] Clerk **production** instance and keys. API `CORS_ORIGINS` lists the real web addresses.
- [ ] Generate new Razorpay **test** keys: the pair in `.env` was rejected (401) on 5 December 2026.
- [ ] Cloudinary signed upload preset (`CLOUDINARY_UPLOAD_PRESET`) with allowed formats and size.
- [ ] `ADMIN_USER_IDS`, `CRON_SECRET`, `PAYOUT_DATA_KEY` set. A copy of `PAYOUT_DATA_KEY` is stored
      outside the database.
- [ ] Admin accounts have two-step verification.
- [ ] Atlas network access allows the API host and your machine.
- [ ] `npm run sync:indexes` run in `server/` against production. It had not run as of
      4 December 2026.

### Domain and hosting

- [ ] DNS for the site, the API and Clerk. SPF, DKIM and DMARC for email
      ([EMAIL_SETUP.md](EMAIL_SETUP.md)).
- [ ] Confirm which host serves the web app. `public/_headers` (security headers) and
      `public/_redirects` are written for Cloudflare Pages; Vercel ignores both.
- [ ] Branch protection on `main`. A push can deploy straight to production, and a private
      repository needs a paid GitHub plan to enforce protection.

### Approvals

- [ ] Google OAuth consent screen approved for production, with the privacy policy at `/privacy`.
- [ ] Razorpay KYC complete.
- [ ] Razorpay Route approved, or you stay on `PAYOUT_MODE=manual` ([PAYOUTS.md](PAYOUTS.md)).
- [ ] Only after the above: live keys and `PAYMENTS_ENABLED=true` on the API.

### Professional advice

- [ ] **CA** review: platform fee (5%, minimum ₹49), artist commission (10%), GST, TDS/TCS,
      commission invoices, and the money side of the refund policy.
- [ ] **Lawyer** review of every page under `/legal/`. They are drafts. Include what happens to the
      money on a late client cancellation, and that staff can read messages in disputed or flagged
      cases.
- [ ] Legal entity name, address, support email and grievance officer filled in
      (`VITE_LEGAL_ENTITY_NAME`, `VITE_SUPPORT_EMAIL`, `VITE_GRIEVANCE_OFFICER_NAME`,
      `VITE_GRIEVANCE_OFFICER_EMAIL`).

## C. Go / no-go gates

All must be **GO**. Write the date and what you saw.

| ✓ | Gate | Passes when | Date / evidence |
| --- | --- | --- | --- |
| ☐ C1 | CI | Every check on the commit you will deploy is green | |
| ☐ C2 | Dependencies | `npm audit --omit=dev --audit-level=high` finds nothing, in the root and in `server/` | |
| ☐ C3 | Smoke test | `node scripts/smoke.mjs` on staging, Razorpay TEST mode, **exit code 0 with nothing skipped**. Until gig posting is built this needs a gig put into the *staging* database by hand (`--gig-id`) | |
| ☐ C4 | Live money | You paid a real ₹1 and refunded it. The booking showed paid, then refunded. See below | |
| ☐ C5 | Webhooks | In production, Razorpay and Clerk dashboards show successful deliveries, and the API log shows `"outcome":"success"` | |
| ☐ C6 | Google sign-in | An account that is not a listed test user signs in | |
| ☐ C7 | Legal pages | Reviewed text is live on the production domain, and the draft banner is off (`LEGAL_DRAFT_BANNER_VISIBLE` in `src/domain/legalVersions.ts`) | |
| ☐ C8 | Email | A real notification email arrives in Gmail **and** Outlook, not in spam | |
| ☐ C9 | Scheduled jobs | `/admin` shows a last job run under 10 minutes old, with no `failed` step. Time seen: ______ | |
| ☐ C10 | Speed and access | Initial JavaScript under 250 KB (`npm run build:report`); no serious or critical axe findings (`npx playwright test a11y`); Lighthouse mobile performance 85+ on a public profile **on the live site** (never yet measured there) | |
| ☐ C11 | Backups | You have taken a backup and restored it into a spare database. See below | |

### C4: the ₹1 test

A booking of ₹1 charges the client ₹50 (₹1 plus the ₹49 minimum fee). To pay and refund exactly ₹1,
use a Razorpay payment link: that proves your live account, but not Cultgig's webhook. To prove
Cultgig, make a ₹1 booking with two accounts you own: the client sends an enquiry and the artist
sends the ₹1 proposal **from the chat in Messages** (the enquiry's own reply box needs at least
₹100). Pay the ₹50, cancel it as the **artist** (everything is refunded; the test artist gets one
strike), and check the refund in both places. Do both.

### C11: what to know about backups

The free MongoDB Atlas cluster has no automatic backups. Take one yourself, at least daily in week 1:

```bash
mongodump --uri="$MONGODB_URI" --gzip --archive="cultgig-$(date +%F).gz"
```

The file holds personal data: store it encrypted, off your laptop, and delete old copies. Saved
payout details are unreadable without `PAYOUT_DATA_KEY`. Uploaded media lives in Cloudinary and is
not in this backup.

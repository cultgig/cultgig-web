# Security

Last reviewed: 5 December 2026.

## Reporting a vulnerability

Email the address in `VITE_SUPPORT_EMAIL` with steps to reproduce. Please don't open a public issue.

## Open risk: rotate the Cloudinary key and secret

A real Cloudinary API key and secret were committed in `.env.example` (commit `7f0b3b607aff`), and
the same secret was still in a local `.env` on 5 December 2026. Anyone who can read the repository
history can use them to upload, change or delete media. Deleting the line doesn't help: **rotate
both in the Cloudinary console**, update the server's environment, and remove the `VITE_CLOUDINARY_*`
secret variables from every `.env`. Other keys needing rotation are listed in
`docs/_migration/SECRETS.md`; Resend and PostHog keys that were bundled into builds on 3 December
2026 should be rotated too.

## Threat model, in plain words

What we protect: people's contact details, private messages, money (bookings, refunds, payouts),
payout details and PAN, uploaded media, and our provider keys.

| Who might attack | What they would try | Main answer |
| --- | --- | --- |
| A signed-in user | Read or change someone else's records by guessing ids | Ownership check on every id (item 1) |
| A signed-in user | Send extra fields to make themselves admin, change a price or rating | Unknown fields are rejected (item 2) |
| Anyone | Slip a database query into a text field | Strings only, and queries are sanitised (item 3) |
| Anyone | Plant script in a name, message or review | Text is only ever shown as text (item 4) |
| Another website | Act as a visitor who is signed in to Cultgig | Header-only tokens, origin allow-list (item 5) |
| Anyone | Fake or replay "payment received" calls | Signed raw bodies, each event once (item 6) |
| A signed-in user | Upload something harmful, or make our server fetch a link | Server-named, typed uploads; no fetching (item 7) |
| A script | Flood sign-ups, applications, reports or messages | Rate limits and spam throttles (item 8) |
| Someone who sees logs or errors | Pick up tokens, payout details or internals | Redaction and bare error responses (items 9, 11) |
| An abusive client | Keep contacting an artist | Block and report |

We trust: Clerk for sign-in, Razorpay and Cloudinary for what they sign, the host for TLS, and the
people listed in `ADMIN_USER_IDS`. **An admin account passes every ownership check**, so protect
those Clerk accounts with two-step verification.

## The checklist, and how each item is checked

Tests live in `server/src/tests`. `npm run lint` and `npm test` in both packages run them all, and
so does CI (`.github/workflows/ci.yml`).

1. **Other people's records (IDOR).** `idor.test.ts` has user B try every action that takes an id or
   slug against user A's records; nothing private comes back and no document changes. The test
   fails when a new action takes an id and has no case.
2. **Mass assignment.** Every input object is a strict zod schema. `security.test.ts` walks every
   action's schema, and sends `role`, `status`, `price`, `userId`, `feeSnapshot` and `ratingAvg` to
   write actions. The few free-form fields are named in that test with the reason.
3. **NoSQL injection.** `mongoose.set("sanitizeFilter", true)` (`server/src/lib/db.ts`): an object
   with a `$` operator in a filter is compared literally unless the code wraps it in `trusted()`.
   `scripts/check-trusted-filters.mjs` fails the lint if an operator is missed. Aggregation
   pipelines are **not** sanitised by Mongoose, so only validated values may go into them.
4. **XSS.** All user text is rendered as text. `scripts/check-no-raw-html.mjs` forbids
   `dangerouslySetInnerHTML`, `innerHTML`, `eval` and friends. Email templates escape every value
   and only link to our own site. Linked media must be `https:`; avatars must be hosted by
   Cloudinary or Clerk. The content security policy is in `public/_headers`.
5. **Sign-in.** The API accepts a token only in `Authorization: Bearer`, never a cookie or the
   address. Clerk's `authorizedParties` is the origin allow-list (`CORS_ORIGINS`). Any other origin
   gets 403 and no CORS headers. Request logs hold the method and path only.
6. **Webhooks.** Signatures are checked against the raw bytes before parsing; secrets are compared
   in constant time. Razorpay and Clerk events are recorded in `webhookEvents`, so a replay changes
   nothing. Clerk (Svix) also rejects old timestamps.
7. **Uploads.** The server chooses each `public_id`, limits type and size, refuses SVG and GIF, and
   checks what Cloudinary actually stored before using it. The only outbound `fetch` goes to
   Razorpay, so a user's link is never requested by our server. Tests: `media.test.ts`,
   `security.test.ts`.
8. **Rate limits** (per minute unless said):

   | What | Limit |
   | --- | --- |
   | Any request, per address | 120 |
   | `/api/rpc`, per user | 120, of which 20 writes |
   | Media signing | 30 per address; 30 an hour per user |
   | Payment check | 30 per address |
   | Jobs endpoint | 10 per address |
   | Webhooks | 600 per address |
   | Account export, account deletion | 5 an hour per user |
   | Contact number, payout method | 10 an hour per user |
   | Showing an artist's payout details (admin) | 30 an hour |
   | Reports | 10 a day per user |
   | Applications | 15 a day; 5 while the account is under 24 hours old |
   | The same application note | 3 gigs in 24 hours, then refused and flagged to staff |

   Sign-in, sign-up and password reset happen at Clerk, which applies its own limits. Per-minute and
   per-hour counters are held in memory: they reset on restart and would not be shared between
   several server instances. The daily ones are in the database.
9. **Secrets and logs.** CI runs gitleaks over the files and the new commits. Tokens, cookies,
   signatures and payout fields are censored by the logger, and request logging records no headers,
   query string or body (`security.test.ts`). Payout details are encrypted with `PAYOUT_DATA_KEY`.
10. **Dependencies.** CI fails on high or critical advisories in what ships
    (`npm audit --omit=dev`) and prints `npm outdated` for both packages. `bun.lock` is also in the
    repository; after changing dependencies, update it as well as `package-lock.json`.
11. **Errors.** A response carries a code, a plain message and a request id that matches the
    `X-Request-Id` header and the logs. Never a stack trace.

## Blocking, reporting and suspension

- **Block.** An artist can block a client they have been in touch with (either side can block from a
  conversation). The blocked person can still read, but can't send messages or offers, and a new
  inquiry looks exactly as if the artist weren't taking any. They are never told. Existing bookings
  stand: cancelling and disputing still work. There is no unblock screen yet.
- **Report.** Profiles, gigs, messages, reviews and people can be reported; staff see them at
  `/admin/reports`. A reported message is shown as the other person saw it.
- **Suspended users.** Setting a user's `status` to `suspended` makes every signed-in action return
  "forbidden", and hides their profile, availability and gigs. **Their Clerk sessions are not
  revoked automatically.** An admin must also ban the user (or revoke their sessions) in the Clerk
  dashboard.

## Authorisation and money

- The UI talks only to the `Backend` interface. Every action authenticates, authorises, validates,
  applies the rules in `src/domain`, then writes. Route guards in the app are a convenience only.
- Money is integer paise, computed on the server. Only a signed Razorpay event confirms a payment.
- Demo mode stores everything in the visitor's own browser and is **not secure by design**. Never use
  it for real users or data. Production builds without API settings never fall back to it.

## Known gaps

- Settings such as hiding a profile or requesting deactivation are not built on the API yet.
- Admin accounts have no second check inside Cultgig.
- Applications sent before 5 December 2026 have no note digest,
  so the identical-note throttle counts only newer applications.

## Before launch (owner checklist)

- [ ] Cloudinary (and the other listed) keys rotated.
- [ ] `npm run sync:indexes` run in `server/` against production.
- [ ] `ADMIN_USER_IDS`, `PAYOUT_DATA_KEY`, `CORS_ORIGINS` set; `TRUST_PROXY_HOPS` matches the host
      (1 on Render). Check in the logs that different visitors are limited separately.
- [ ] Two real accounts used to confirm one can't see the other's bookings and messages.
- [ ] Clerk account-enumeration protection and bot protection checked.
- [ ] SMTP domain authentication (SPF, DKIM, DMARC) verified.
- [ ] If you add a third-party script or API host, update the policy in `public/_headers`.
- [ ] Legal pages reviewed by Indian counsel (DPDP Act 2023, Consumer Protection (E-Commerce) Rules
      2020, IT Rules 2021) and grievance officer details published.

# Security

Last reviewed: 23 November 2026.

## Reporting a vulnerability

Email the address in `VITE_SUPPORT_EMAIL` with steps to reproduce. Please don't open a public issue.

## How Cultgig is protected

### Authorisation lives in the backend, not the UI
- Every marketplace action goes through the `Backend` interface (`src/services/backend`). The backend
  checks the signed-in user on every call and enforces the rules in `src/domain` (proposal
  versioning, exact-version acceptance, booking state machine, application and gig transitions).
- The backend returns only what the viewer may see (`snapshot()`): their own conversations,
  bookings, applications and notifications, plus public data. Route guards in `src/app/guards.tsx`
  are a convenience only.
- Records that don't exist and records that belong to someone else return the same "not found"
  response, so IDs can't be probed.
- Mutations copy only allow-listed fields (`pick(...)` in `demoBackend.ts`), so a tampered request
  can't overwrite owners, IDs, status or sample flags (mass-assignment protection).

### Transactions
- Proposals are append-only. Acceptance must name the exact proposal ID **and** version; stale,
  superseded, expired, own, or already-accepted offers are rejected. The booking is created in the
  same write as the acceptance.
- Booking transitions are validated per role. Only the trusted backend (`system`) can confirm
  payment. Demo mode can confirm a booking only with payment status `not_collected_demo` — never
  `paid`.
- Money is integer paise, computed by the backend from the accepted proposal.
- There is no fake payment success: `createPaymentOrder` fails clearly until a real provider and
  signed-webhook API handler exist.

### Browser
- No `dangerouslySetInnerHTML`, `innerHTML` or `eval`. All user text is rendered as text.
- Linked portfolio media must be `https:` URLs. Uploaded images are re-encoded through a canvas
  (strips metadata, normalises format) and limited to JPG/PNG/WebP up to 10 MB.
- `?next=` redirects accept same-site paths only (`safeNextPath`) — no open redirects.
- External links get `rel="noopener noreferrer"`.
- User input is trimmed, length-limited and stripped of null bytes server-side.
- Cloudflare Pages headers are configured in `public/_headers` and rendered at build time with the
  configured API origin and Clerk Frontend API host. The policy restricts script, connection,
  image, media and frame sources, and sets HSTS, `X-Content-Type-Options`, `Referrer-Policy`, and a
  restrictive `Permissions-Policy`.

### Secrets
- Only public identifiers use `VITE_*` variables. `.env` is git-ignored. No API keys, SMTP passwords,
  OAuth secrets or payment keys exist anywhere in `src/`.
- Production builds without API configuration show a "temporarily unavailable" page. They never
  fall back to demo data. Developer details appear only in development builds.

### Privacy
- Sign-in, email verification and password reset are handled by Clerk. Check its account enumeration protection setting before launch.
- Phone numbers and emails are never shown on public profiles.
- Users can block others (blocked users can't message or send inquiries), report profiles, gigs,
  reviews and users, hide their profile, and request deactivation.

### Dependencies
`bun audit` (23 Nov 2026): no known vulnerabilities in 287 packages. Re-run before every release.

## Demo mode is not secure — by design

Demo mode stores everything, including salted SHA-256 password hashes for demo sign-ups, in the
visitor's own `localStorage`. Anyone with access to that browser can read or change it. That's
acceptable only because demo data is illustrative, never shared between devices, and clearly
labelled. Never use demo mode for real users or real data.

## Before launch (owner checklist)

- [ ] Clerk sessions, MongoDB ownership rules, and API authorization tested with two real accounts.
- [ ] Privileged actions implemented in Express using `src/domain`; secrets stored only in server env.
- [ ] Rate limits on sign-in, sign-up, password reset, messages, inquiries, reports and support tickets.
- [ ] SMTP domain authentication (SPF, DKIM, DMARC) verified.
- [ ] Payment provider approval, idempotent orders and HMAC webhook verification
      (`docs/INTEGRATIONS.md`).
- [ ] If you add third-party scripts or API hosts, update the CSP rendered from `public/_headers`
      in `vite.config.ts`.
- [ ] Legal pages reviewed by Indian counsel (DPDP Act 2023, Consumer Protection (E-Commerce) Rules
      2020, IT Rules 2021) and grievance officer details published.

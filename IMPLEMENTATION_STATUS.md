# Implementation status

Last updated: 5 December 2026 (branch `feat/marketplace-rebuild`).

Legend: ✅ done and tested · 🧪 done in demo mode (needs the API backend for multi-user use) ·
⏳ waiting on external setup · ⛔ blocked by a third party.

| Area | Status | Notes |
|---|---|---|
| Design system (DESIGN.md olive palette, Bricolage Grotesque + Poppins, shadcn/ui, Phosphor) | ✅ | Single-source CSS tokens. No Lucide icons remain |
| Public marketplace (home, explore, categories, profiles) | ✅ | URL-synced search, 8 filters, 5 sorts, no-result states |
| Marketing, FAQ, guides, support, accessibility | ✅ | Copy updated to match real behaviour |
| Legal & compliance pages (11) | ✅ draft | Every page carries "Draft — requires legal review" |
| Auth screens + session handling | ✅ tested with Clerk mocked · ⏳ manual QA | Clerk sign-in/up (Google, email), role intent, guards, sign-out. Demo mode uses sample accounts only |
| Artist & client onboarding | 🧪 | Step validation, draft save, preview |
| Artist workspace (10 screens) | 🧪 | |
| Client workspace (8 screens incl. gig wizard and comparison) | 🧪 | |
| Messaging + versioned negotiation | 🧪 | Rules in `src/domain/proposals.ts` (unit-tested) |
| Booking lifecycle | 🧪 | State machine in `src/domain/bookings.ts` (unit-tested) |
| Bookings list, detail and actions (API) | ✅ tested | Run `npm run sync:indexes` before deploying. Confirmation comes from the Razorpay webhook. Cancellation and disputes: see below |
| Scheduled jobs | ✅ tested · ⏳ | Schedules need configuring (`docs/CRON_SETUP.md`). Includes payment reconciliation and payout release (`docs/PAYOUTS.md`) |
| Notifications, reviews, reports, blocking, settings | 🧪 | Reports and blocking are on the API |
| Security hardening (permission matrix, injection, limits, logging, spam throttles) | ✅ tested | `docs/SECURITY.md`. **Cloudinary key rotation is still open** |
| Gig applications (API) | ✅ tested | Apply, withdraw and list. Run `npm run sync:indexes` in `server/` before deploying. No email is sent. Chat messages are not yet masked |
| Express marketplace API + MongoDB | ⏳ | Session, role, snapshot, artist-side and application calls are wired; some client actions are not implemented |
| Google OAuth | ⏳ | Configure credentials in Clerk (`docs/INTEGRATIONS.md`) |
| Transactional email | ⏳ | Configure Resend and test delivery |
| Razorpay payments (test mode) | ✅ tested · ⏳ | Server orders, signed webhooks, late-payment refunds and reconciliation. Not yet run against Razorpay: the test key pair is rejected. See `docs/PAYMENTS_TEST.md` |
| Payouts and earnings | ✅ tested against fakes · ⏳ | Manual and Razorpay Route modes, earnings page, commission statement (`docs/PAYOUTS.md`). Set `PAYOUT_DATA_KEY` |
| Cancellation, refunds, disputes, staff area | ✅ tested against fakes · ⏳ | `/admin`, `docs/CANCELLATION_DISPUTES.md`. Client-side refund preview not built |
| Reviews (artist side, submit rule, staff keep/hide) | ✅ tested | `/artist/reviews`. Client submit form is basic; the full one comes with the client pack |
| Artist dashboard and settings (one cached payload, data export, account deletion) | ✅ tested · browser unchecked | `getArtistDashboard`, `/settings`. The 30s cache is per server instance |
| Live payments and payouts | ⛔ | Needs provider approval (Razorpay Route / Cashfree Easy Split). Live keys are refused unless `PAYMENTS_ENABLED=true` |
| PostHog | ✅ | SDK integration supports page views, identity and exception capture; requires `VITE_POSTHOG_KEY` at runtime. |
| Cloudinary | ⏳ | Server-side signing/upload integration is still needed; credentials belong in server environment variables. |

## Verification (23 Nov 2026)
- `tsc --noEmit`: 0 errors · `vite build`: passes (entry chunk 325 kB / 87 kB gzip).
- Vitest: 45 tests passing (domain rules, backend authorisation, security, discovery, routing).
- Headless Chrome: 156 page loads (69 routes × 2 widths, 3 sign-in states), with 0 console errors,
  0 horizontal overflow and 0 blank pages. The full negotiate → book → complete → review and
  post-gig → apply → compare → counter-offer journeys pass at 1366 px and 390 px, including against
  the production build with the production CSP.
- `bun audit`: 0 known vulnerabilities.

## Known limitations
- Demo mode is single-browser. Tabs in the same browser stay in sync, but different devices don't.
- Audio and video portfolio items are links (https). Direct upload requires the API's signed
  Cloudinary integration.
- Search runs in the browser over the loaded profiles. Move it to indexed API queries as the backend is wired.
- Platform fee is ₹0 until the fee policy is decided. The data model already carries it.
- Some legacy photographs are generic stock. Replace them with real artist work as artists join.

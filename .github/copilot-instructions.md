# Cultgig – repository rules for Copilot

## Product
Cultgig is a web-only, two-sided marketplace for Indian creative artists and clients. We are building the ARTIST side first.

## Stack (do not substitute)
- Frontend: React 18, TypeScript, Vite, Tailwind, shadcn/ui, Phosphor icons. Fonts: Bricolage Grotesque (headings), Poppins (body).
- Auth: Clerk (Google + email). NO phone/mobile OTP. Browser uses @clerk/clerk-react; API verifies sessions with @clerk/express.
- API: Node.js 20 + Express + TypeScript in `server/`. Validation with zod. Logging with pino.
- Database: MongoDB Atlas free cluster via Mongoose. Money is INTEGER PAISE everywhere.
- Media: Cloudinary (image, audio, video) with SERVER-SIGNED uploads. Never store media in MongoDB or on the server disk.
- Payments: Razorpay. Amount is computed on the server. A booking becomes Paid only from a verified, idempotent webhook.
- Hosting: Cloudflare Pages (frontend), Render free web service (API). Free plans only. No paid add-ons, no paid SDKs.
- Use only the stack specified above; do not reintroduce a removed provider.

## Architecture rules
1. The UI talks only to the `Backend` interface in `src/services/backend/types.ts`. Keep it. `demoBackend.ts` must keep working for local demos.
2. Pure business rules live in `src/domain/*` (proposals, bookings, gigs, money, errors, locations, fees, cancellation, timers). They import nothing from React, the DOM, Express or Mongoose. The server imports them. Every rule has unit tests.
3. Roles, onboarding state, ownership and payment state are SERVER-OWNED in MongoDB. Never trust role, user id, price, fee or status sent by the browser.
4. Every API action: authenticate (Clerk) → authorize (role + ownership) → validate (zod) → run domain rule → write → return a typed result. Errors are `DomainError` with a code; map them to HTTP status in one place.
5. Secrets: only `VITE_*` public values in the frontend (Clerk publishable key, API base URL, Cloudinary cloud name, Razorpay key id, PostHog). Everything else is server env. Never log secrets, tokens, or full request bodies.
6. Free-tier discipline: no WebSockets (use cursor polling), no local file writes on the server, no unbounded queries, always paginate, always index, keep Mongo pool small (max 10).
7. Idempotency: webhooks, cron jobs and "create" endpoints must be safe to run twice.
8. Contact details (phone, email, social handles, UPI ids) are masked in chat until a booking is confirmed.

## Code style
- TypeScript strict. No `any` without a comment. No unused exports.
- Components: small, typed props, loading/empty/error states always present.
- Accessibility: labels, focus order, keyboard use, `aria-live` for toasts, visible focus ring, contrast AA.
- Copy: plain, warm, short. Indian English. Prices as ₹ with Indian digit grouping.
- Tests: Vitest for domain + API (supertest + mongodb-memory-server). Never delete a failing test to make it pass.

## Done means
`npm run typecheck && npm run lint && npm test && npm run build` all pass, plus the same inside `server/`. No console errors. No TODO left without an issue note.

## Client side (building now)

Cultgig is ONE web app for two sides. The artist side is complete. We are completing the client side in the same codebase, database and design system. Never fork a component, a model or a rule — extend it with a role branch.

Rules specific to this phase:
1. Reuse before adding. Offers, bookings, payments, payouts, chat, notifications, disputes, reviews and masking already exist and are tested. The client side calls the SAME actions with the client role. If a rule needs a client variant, add a branch to the existing domain function; do not write a parallel one.
2. Replace every `handler: unavailable` stub you are asked to implement in `server/src/rpc/registry.ts`. Keep the action name and role exactly as registered so the frontend keeps working.
3. Artist discovery is SERVER-SIDE and paginated. Never load all artists into the browser. The snapshot must not grow.
4. Atlas free allows 100 operations per second: every list is cursor-paginated, indexed, and capped. No `find()` without a limit. No N+1 loops.
5. Clients see a PUBLIC projection of an artist: never email, phone, payout data, raw quickAnswers, strikes or internal status.
6. Money stays integer paise. The client's payable total is `booking.feeSnapshot.clientTotalPaise`, computed on the server and never sent from the browser.
7. A user can hold both roles. The UI shows one active role at a time, switched through `setActiveRole`. Data access is checked per action, never by the UI's current role.
8. Contact details stay masked in chat until the booking is confirmed. The client side obeys the same masking as the artist side.
9. Every new screen ships with loading, empty, error and offline states, axe-clean markup, and tokens from the design system — no hardcoded colours or sizes.

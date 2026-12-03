# Cultgig — instructions for Copilot

## Product
Cultgig is a web-only (no mobile app) two-sided marketplace for Indian creative artists (singers, bands, DJs, photographers, videographers, makeup, mehendi, tattoo, painters, decorators, hosts…) and clients (individuals, businesses, planners). Core flow: client posts a gig or sends an inquiry → artist applies/replies → versioned offers → accept → booking → client pays on Cultgig → event → artist delivers → client confirms → payout → review.

## Stack (do not change)
React 18 + TypeScript + Vite, Tailwind, shadcn/ui, Phosphor icons, Bricolage Grotesque (headings) + Poppins (body). Custom router in `src/lib/router.tsx`; routes in `src/app/routes.tsx` (lazy). Vitest for tests. Hosted on Vercel. Backend: **Appwrite** (Auth, Databases, Functions, Messaging, Realtime). Media: **Cloudinary**. Payments: **Razorpay** (Standard Checkout + Route for payouts). Analytics: PostHog.

## Architecture rules
1. The UI talks only to the `Backend` interface in `src/services/backend/types.ts`. Keep that interface stable. Implement `appwriteBackend.ts`; never let it fall back to demo data.
2. All privileged changes run on the server: one Appwrite Function `cultgig-api` (action router) for marketplace logic, plus Vercel routes in `api/` for Razorpay and Cloudinary signing. The browser NEVER writes marketplace collections directly.
3. Business rules live in `src/domain/*` (proposals, bookings, gigs, money, errors) and are pure and unit-tested. Reuse them on the server by copying with `scripts/sync-domain.mjs`. Do not duplicate rules.
4. Money is integer paise everywhere. Fees come only from `computeBookingFees()` in `src/domain/money.ts`. Never compute fees in a component.
5. A booking becomes Paid and Confirmed ONLY from the verified Razorpay webhook. Never from a redirect or a client call.
6. Roles, onboarding state, booking status, payment status and amounts can be changed only by the server.
7. Secrets never use the `VITE_` prefix. Only public IDs go in `VITE_*`.
8. Errors: throw `DomainError` (see `src/domain/errors.ts`). Messages are user-safe, short, and never contain internal IDs.
9. Every page has five states: loading (skeleton), empty, error (with retry), success, disabled. Use `src/components/shared/states.tsx`.
10. Use `type-*` text classes and the tokens in `DESIGN.md`. No hard-coded colours or font sizes. Buttons at least 44px tall on phones. Visible focus ring. Never use colour alone for status.
11. Accessibility: one `h1` per page, labelled inputs with `aria-describedby` for errors, dialogs trap focus.
12. Write or update Vitest tests with every domain or server change. Run `npm run lint`, `npm run test`, `npm run build` (and `node --test api/` for API routes) before saying you are done.
13. Do not install a new library unless asked. If one is truly needed, say why first.
14. Keep changes small and in the files named by the prompt. Do not refactor unrelated code.

## Fee model (assumption, one constant)
Client service fee 5% (minimum ₹49) added at checkout; artist commission 10% taken from the artist's share. Defined only in `FEES` inside `src/domain/money.ts`.

## Time rules
Awaiting payment expires after 48 hours. Completion pending auto-completes after 48 hours. Offers expire on their `validUntil` date. Review window 30 days after completion.

## Tone of UI copy
Plain, friendly, short. No jargon, no blame. Say what happened and what to do next.
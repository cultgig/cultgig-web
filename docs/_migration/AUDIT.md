# Appwrite Migration Audit

Audit date: 2026-12-03

Scope: repository-wide case-insensitive search for `appwrite`, excluding `.git`, `node_modules`, `dist`, `coverage`, and source maps. The attached MongoDB playground snapshot outside this repository was not part of the repository audit.

## 1. Files mentioning Appwrite

### (a) Code

- `functions/cultgig-api/src/accounts.ts`
- `functions/cultgig-api/src/db.ts`
- `functions/cultgig-api/src/helpers.ts`
- `functions/cultgig-api/src/index.ts`
- `functions/cultgig-api/src/snapshot.ts`
- `functions/cultgig-api/src/_shared/types/marketplace.ts`
- `scripts/appwrite/check.ts`
- `scripts/appwrite/client.ts`
- `scripts/appwrite/setup.ts`
- `src/pages/auth/AuthPages.tsx`
- `src/pages/public/LegalPages.tsx`
- `src/pages/shared/ReadinessPage.tsx`
- `src/services/backend/appwriteBackend.ts`
- `src/services/backend/appwriteBackend.test.ts`
- `src/services/backend/demoBackend.ts`
- `src/services/backend/index.ts`
- `src/services/backend/serverClient.ts`
- `src/services/backend/serverClient.test.ts`
- `src/services/backend/types.ts`
- `src/services/media.ts`
- `src/types/marketplace.ts`

### (b) Config

- `.env.example`
- `appwrite.config.json`
- `functions/cultgig-api/package.json`
- `package.json`
- `src/config/env.ts`
- `src/config/env.test.ts`
- `vercel.json`

### (c) Docs

- `docs/archive/AUDIT-2026-08.md`
- `docs/archive/IMPLEMENTATION_PLAN-2026-11-17.md`
- `docs/APPWRITE_SETUP.md`
- `docs/INTEGRATIONS.md`
- `docs/_migration/AUDIT.md`
- `IMPLEMENTATION_STATUS.md`
- `PAYMENTS_AND_COMPLIANCE.md`
- `README.md`
- `SECURITY.md`

### (d) Tests and test fixtures

- `src/services/backend/appwriteBackend.test.ts`
- `src/services/backend/serverClient.test.ts`
- `src/config/env.test.ts`
- `tests/functions/fakeDb.ts`
- `tests/functions/router.test.ts`

### (e) Other

- `.agents/skills/appwrite-cli/SKILL.md`
- `.agents/skills/appwrite-typescript/SKILL.md`
- `.github/copilot-instructions.md`
- `.gitignore`
- `bun.lock`
- `functions/cultgig-api/package-lock.json`
- `package-lock.json`

## 2. Reusable, backend-agnostic pieces to port before deletion

| Path | Porting purpose |
|---|---|
| `functions/cultgig-api/src/router.ts` | Typed Zod action registry, authentication requirements, payload validation, unknown-action rejection, safe DomainError mapping, and structured JSON-safe action logging. |
| `functions/cultgig-api/src/snapshot.ts` | Builds the exact public plus viewer-scoped marketplace snapshot and applies server-side privacy projection/filtering for records and contact fields. |
| `tests/functions/fakeDb.ts` | Implements an in-memory database interface for deterministic unit tests of routers and snapshot privacy without Appwrite SDK calls. |
| `src/services/backend/serverClient.ts` | Parses `{ok,data}` responses, maps API and network failures to `DomainError`, applies read retries, and centralizes response/client timeout behavior. |

The UI action surface derived from `src/services/backend/types.ts` is:

**AuthApi**

- `getSessionUser`
- `signUp`
- `signIn`
- `signInWithGoogle`
- `completeOAuth`
- `signOut`
- `requestEmailVerification`
- `confirmEmailVerification`
- `requestPasswordReset`
- `resetPassword`
- optional demo-only `signInAsDemoUser`

**MarketplaceApi**

- `snapshot`
- `updateAccount`
- `setActiveRole`
- `addRole`
- `updateSettings`
- `requestDeactivation`
- `saveArtistOnboarding`
- `saveClientOnboarding`
- `updateArtistProfile`
- `upsertServicePackage`
- `deleteServicePackage`
- `addPortfolioItem`
- `updatePortfolioItem`
- `removePortfolioItem`
- `reorderPortfolio`
- `setUnavailableDates`
- `toggleSavedArtist`
- `saveGig`
- `setGigStatus`
- `applyToGig`
- `withdrawApplication`
- `setApplicationStatus`
- `openApplicationConversation`
- `startInquiry`
- `sendMessage`
- `markConversationRead`
- `sendProposal`
- `respondToProposal`
- `withdrawProposal`
- `transitionBooking`
- `confirmBookingWithoutPayment`
- `createPaymentOrder`
- `markNotificationRead`
- `markAllNotificationsRead`
- `submitReview`
- `report`
- `blockUser`
- `createSupportTicket`
- optional demo-only `resetDemoData`
- `subscribe`

## 3. Browser-exposed `VITE_*` variables

Union of names from `.env.example` and `src/config/env.ts`:

| Variable | Secret-sensitive name? | Classification / migration action |
|---|---:|---|
| `VITE_APP_MODE` | No | Public build-mode flag |
| `VITE_POSTHOG_KEY` | No exact sensitive pattern; public project key | Public analytics identifier; may remain browser-exposed |
| `VITE_POSTHOG_HOST` | No | Public analytics host |
| `VITE_SITE_URL` | No | Public canonical URL |
| `VITE_APPWRITE_ENDPOINT` | No | Public provider endpoint; remove when Appwrite is deleted |
| `VITE_APPWRITE_PROJECT_ID` | No | Public provider project identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_DATABASE_ID` | No | Public provider/database identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_STORAGE_BUCKET_ID` | No | Public provider/storage identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_USERS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_ARTIST_PROFILES_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_CLIENT_PROFILES_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_GIGS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_APPLICATIONS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_CONVERSATIONS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_MESSAGES_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_PROPOSALS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_BOOKINGS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_NOTIFICATIONS_COLLECTION_ID` | No | Public table/collection identifier; remove when Appwrite is deleted |
| `VITE_APPWRITE_API_FUNCTION_ID` | No | Public Function identifier; replace with Express API route configuration |
| `VITE_GOOGLE_OAUTH_ENABLED` | No | Public OAuth feature flag |
| `VITE_PAYMENTS_ENABLED` | No | Public feature flag; server must independently enforce payment availability |
| `VITE_RAZORPAY_KEY_ID` | No exact sensitive pattern; public checkout key | Public Razorpay key ID; keep public, but never confuse it with `RAZORPAY_KEY_SECRET` |
| `VITE_LEGAL_ENTITY_NAME` | No | Public legal content |
| `VITE_ENTITY_TYPE` | No | Public legal content |
| `VITE_REGISTERED_ADDRESS` | No | Public legal content |
| `VITE_SUPPORT_EMAIL` | No | Public support contact |
| `VITE_SUPPORT_PHONE` | No | Public support contact |
| `VITE_GRIEVANCE_OFFICER_NAME` | No | Public legal identity |
| `VITE_GRIEVANCE_OFFICER_EMAIL` | No | Public support contact |
| `VITE_CIN_LLPIN` | No | Public legal identifier |
| `VITE_GSTIN` | No | Public tax identifier |
| `VITE_INSTAGRAM_URL` | No | Public social URL |
| `VITE_LINKEDIN_URL` | No | Public social URL |
| `VITE_YOUTUBE_URL` | No | Public social URL |
| `VITE_CLOUDINARY_API_KEY` | **Potential secret risk**: key name, though this environment sample presents it as a public Cloudinary credential | Rotate if previously exposed; remove browser usage and move server uploads/server signing to `CLOUDINARY_API_KEY` |
| `VITE_CLOUDINARY_CLOUD_NAME` | No | Public Cloudinary cloud name |

No `VITE_*` name in the sample or config exactly contains `SECRET`, `KEY_NAME`, `PASSWORD`, or `TOKEN`. `VITE_CLOUDINARY_API_KEY` is nevertheless a credential-looking value and should not be retained in browser configuration.

Server-only values already called out outside the VITE set include `CLOUDINARY_API_SECRET`, `APPWRITE_API_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `POSTHOG_API_KEY`, and payment/database credentials. If Appwrite is removed, Appwrite-specific server names must be removed and provider replacements provisioned server-side.

## 4. Unsafe server payment routes

| Route | Why it is unsafe |
|---|---|
| `api/create-order.js` | It accepts a caller-supplied `amount` and `receipt` and creates a Razorpay order without auth, a booking lookup, server-computed amount, ownership checks, idempotency, or binding the order to one booking/user. |
| `api/verify-payment.js` | It verifies only the Razorpay signature and returns success without checking or creating server-side order/booking state, confirming amount/currency or expected booking, marking payment records, preventing replay, or executing the authorized booking transition. |

## 5. Appwrite → replacement

| Appwrite capability | Replacement |
|---|---|
| Auth | Clerk |
| Databases | MongoDB + Express |
| Functions | Express routes |
| Messaging | Resend |
| Realtime | Polling |
| Storage | Cloudinary |

## 6. Immediate migration cautions

- Rotate all deployed secrets even if they were previously generated but never committed; the repository cannot establish whether values in local or deployment environments were exposed.
- Do not remove Appwrite until the replacement auth, database, route, storage, messaging, and polling contracts are available and tested.
- Preserve the backend-agnostic snapshot shape, Zod router behavior, DomainError contract, and fake-DB test coverage during the port.
- Remove browser Appwrite IDs/preferences and account-preference role/onboarding state; the replacement backend must be the only authority for roles and onboarding completion.

# Integrations

Provider features stay off until configured, tested end to end, and approved for launch. Demo mode
does not send email or collect real payments.

## API and database

The API is a Node.js/Express service in `server/`, authenticated with Clerk and backed by MongoDB.
Set the server-only variables from `server/.env.example` in the API environment. The production
frontend adapter covers sign-in, roles and the marketplace snapshot only; other actions report that
they are not available yet, so keep demo mode for normal local use.

## Clerk and Google OAuth

1. Configure the Clerk application for the production frontend and API origins.
2. Add Google as an OAuth provider in Clerk and configure its redirect URLs with Google Cloud.
3. Set `VITE_CLERK_PUBLISHABLE_KEY` in the frontend and `CLERK_SECRET_KEY`,
   `CLERK_PUBLISHABLE_KEY`, and `CLERK_WEBHOOK_SECRET` in the API environment.
4. Run the checks in [`MANUAL_QA.md`](MANUAL_QA.md) and test the webhook.

Keep all secret credentials in the server environment, never in `VITE_*` variables.

## Transactional email

Use Resend for transactional email. Verify the sending domain (SPF, DKIM and DMARC), then configure
`RESEND_API_KEY` and `EMAIL_FROM` in the API environment and test delivery before enabling account
verification or marketplace notifications.

## Cloudinary media

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` only in the API
environment. The browser may use the cloud name; upload authorization must be generated server-side.

## Payments

### Status: disabled

Cultgig is a multi-vendor marketplace and needs written provider approval, seller verification, and
legal review before live transactions. Keep payments disabled.

The former Vercel order and verification routes have been removed. Production payment creation and
webhook handling must live in Express, use server-calculated integer paise, verify Razorpay's
raw-body signature, and be idempotent before payments can be enabled.

Configure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in the API
environment. `VITE_RAZORPAY_KEY_ID` is public and must never be treated as a secret.

## Free-tier deployment

Use free plans only: a MongoDB Atlas free cluster, a free API service, and a static frontend host.
Avoid paid database tiers, add-ons, or provider features until explicitly approved.

## Post-launch: rich social previews

The public artist profile currently sets browser title and description after the frontend loads.
Add server-side rendering for `/artists/:slug` after launch so crawlers and social platforms receive
profile-specific Open Graph metadata in the initial HTML response.

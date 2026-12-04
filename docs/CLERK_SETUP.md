# Clerk setup

Clerk authenticates API requests. Cultgig stores application roles and onboarding state in MongoDB; Clerk metadata and client-provided role fields are never authorization sources.

## Dashboard configuration

In the selected Clerk application:

1. Enable **Email address** with **verification code**. Password sign-in is optional. Enable the **Google** social connection.
2. Disable **Phone number** everywhere (sign-up, sign-in, contact field). The app shows whatever Clerk is configured to ask for, so this setting is what keeps phone fields away.
3. Set the sign-in and sign-up URLs to the routes used by the frontend (currently `/sign-in` and `/sign-up`).
4. Add the deployed frontend origin (for example `https://www.cultgig.com`) and local development origin `http://localhost:3000` to the allowed origins. Keep `CORS_ORIGINS` in the API environment aligned with these frontend origins.
5. Create a webhook endpoint at `https://<api-domain>/webhooks/clerk` and subscribe to `user.updated` and `user.deleted`. Store the generated signing secret as the server-only `CLERK_WEBHOOK_SECRET`.

The API uses the verified Clerk session from `clerkMiddleware` with `authorizedParties` set to the configured frontend origins. It bootstraps missing MongoDB users with no roles; users choose roles through the authenticated `addRole` action.

6. Consider enabling **Require express consent to legal documents** (Legal settings) with the terms and privacy URLs. The app shows an agreement notice under the sign-up form but has no checkbox of its own.

## Browser app

- `VITE_CLERK_PUBLISHABLE_KEY` is required in production mode. The browser uses `@clerk/clerk-react` (Clerk Core 2; npm marks it deprecated in favour of `@clerk/react`).
- Theme and heading overrides live in `src/features/auth/clerkTheme.ts`.
- `public/_headers` is rendered during the Vite build with the active Clerk Frontend API host and API origin. The production Frontend API host currently configured by this project is `clerk.cultgig.com`; update `vite.config.ts` if that domain changes.
- Manual checks: [`MANUAL_QA.md`](MANUAL_QA.md).

## Required server configuration

Configure `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_WEBHOOK_SECRET`, and `CORS_ORIGINS` in the server deployment environment. Never expose the secret key through a `VITE_` variable. Do not copy secrets into this document.

# Clerk setup

Clerk authenticates API requests. Cultgig stores application roles and onboarding state in MongoDB; Clerk metadata and client-provided role fields are never authorization sources.

## Dashboard configuration

In the selected Clerk application:

1. Enable **Email address** with **verification code**. Password sign-in is optional.
2. Disable the **Phone number** sign-in and sign-up strategy. Cultgig does not implement phone/mobile OTP.
3. Set the sign-in and sign-up URLs to the routes used by the frontend (currently `/sign-in` and `/sign-up`).
4. Add the deployed Cloudflare Pages origin (for example `https://<project>.pages.dev`) and local development origin `http://localhost:3000` to the allowed origins. Keep `CORS_ORIGINS` in the API environment aligned with these frontend origins.
5. Create a webhook endpoint at `https://<api-domain>/webhooks/clerk` and subscribe to `user.updated` and `user.deleted`. Store the generated signing secret as the server-only `CLERK_WEBHOOK_SECRET`.

The API uses the verified Clerk session from `clerkMiddleware` with `authorizedParties` set to the configured frontend origins. It bootstraps missing MongoDB users with no roles; users choose roles through the authenticated `addRole` action.

## Required server configuration

Configure `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_WEBHOOK_SECRET`, and `CORS_ORIGINS` in the server deployment environment. Never expose the secret key through a `VITE_` variable. Do not copy secrets into this document.

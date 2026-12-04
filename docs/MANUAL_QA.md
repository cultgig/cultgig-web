# Manual QA: Clerk sign-in

Run these checks before releasing any change to sign-in, sign-up, route guards or sign-out. Demo mode
does not load Clerk, so every check here needs production mode.

## Setup

1. **Clerk dashboard** (development instance):
   - Email address on, with email verification code.
   - Google social connection on.
   - Phone number off for sign-up, sign-in and as a contact field.
2. **Frontend** (`.env.local` in the repository root):

   ```
   VITE_APP_MODE=production
   VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
   VITE_API_BASE_URL=http://localhost:4000
   VITE_CLOUDINARY_CLOUD_NAME=...
   VITE_PAYMENTS_ENABLED=false
   ```

3. **API** (`server/.env`; the server reads this folder, not the root `.env`):

   ```
   MONGODB_URI=...
   CLERK_SECRET_KEY=sk_test_...
   CLERK_PUBLISHABLE_KEY=pk_test_...
   CORS_ORIGINS=http://localhost:3000
   ```

4. Start the API with `npm run dev --prefix server`, then the app with `npm run dev`.
5. Open <http://localhost:3000> in a private window with DevTools open. Keep the Console and
   Application → Storage tabs handy.

Use a Google account and an email address that have no Cultgig account yet. In a Clerk development
instance, an address such as `you+clerk_test@example.com` accepts the verification code `424242`.

## What to expect after sign-in

| Account state on the server | Lands on |
|---|---|
| No roles | `/onboarding` (role chooser) |
| Artist, onboarding not finished | `/onboarding/artist` |
| Anything else, including client only | `/artist/dashboard` (client only sees "Become an artist") |

A page you were sent away from (`/sign-in?redirect=…`) wins over the last two rows.

**Known limit:** the API does not yet save onboarding. "Save draft" and "Finish" show
"This isn't available yet", so no real account can complete artist onboarding.

## 1. Sign up with Google

- [ ] On the homepage, choose **Join as an artist**. The URL is `/sign-up?role=artist`.
- [ ] The card shows the Cultgig wordmark and the heading **Create your Cultgig account**.
- [ ] **Continue with Google** is above the email fields. There is no phone field.
- [ ] Complete Google sign-up. You pass through "Signing you in…" and land on `/onboarding/artist`.
- [ ] In the Network tab, `/api/rpc` was called with `me`, then `addRole`.
- [ ] The account menu shows your name and email.

## 2. Sign up with email

- [ ] Sign out first. From the header, choose **Join Cultgig** (`/sign-up`, no role).
- [ ] Enter an email and password. Enter the verification code on Clerk's screen. The page does not
      fully reload between steps.
- [ ] You land on `/onboarding` (role chooser). No `addRole` request was sent before you chose.
- [ ] Choose **Hire creative talent**. You reach client onboarding.
- [ ] Visit `/artist/dashboard`. You see **Become an artist**, not an error.
- [ ] Choose **Become an artist**. You reach `/onboarding/artist`.

## 3. Sign out

- [ ] Account menu → **Sign out**. You return to `/` and the header shows **Sign in**.
- [ ] The Back button does not show any account data.
- [ ] Session storage has no `cultgig:role-intent` or `cultgig:redirect`.
- [ ] With PostHog configured on a non-localhost preview, the next event has a new anonymous ID.
      PostHog does not start on localhost.

## 4. Sign in

- [ ] While signed out, visit `/artist/earnings`. The URL becomes
      `/sign-in?redirect=%2Fartist%2Fearnings`.
- [ ] The heading is **Welcome to Cultgig**, with Google first.
- [ ] Sign in with the Google account from check 1. Artist onboarding is unfinished, so you land on
      `/onboarding/artist`.
- [ ] Sign out, then sign in with the email account from check 2.
- [ ] **Forgot password?** (on the password step) completes inside Clerk's screens.
- [ ] `/verify-email`, `/forgot-password` and `/reset-password` show "We couldn't find that page".

## 5. Refresh while signed in

- [ ] On `/onboarding/artist` and on `/artist/dashboard`, press reload. You see a loading skeleton,
      then the same page. You are never bounced to `/sign-in`.
- [ ] Open a second tab and sign out there. The first tab drops to signed out.

## Always check

- [ ] No Content Security Policy errors in the Console on the built Cloudflare Pages preview
      (headers are generated from `public/_headers` during `npm run build`).
- [ ] Local storage holds no roles or onboarding flags. Clerk and PostHog keep their own keys.
- [ ] In the Clerk dashboard, the test users have no roles in public, private or unsafe metadata.

## Failure checks

- [ ] Remove `VITE_CLERK_PUBLISHABLE_KEY` and restart: you see "Cultgig is temporarily unavailable",
      not demo data.
- [ ] Stop the API while signed in and reload `/artist/dashboard`: you see an error with
      **Try again** and **Sign out**.

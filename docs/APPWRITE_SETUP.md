# Appwrite setup guide

This guide takes Cultgig from **demo mode** (data in the browser) to **production mode** (data in
Appwrite). Do the steps in order. Nothing here requires changing React components: the UI talks to
the `Backend` interface in `src/services/backend/types.ts`, and you replace the demo implementation
with Appwrite.

> **What already works with Appwrite today:** sign-up, sign-in, sign-out, session restore, email
> verification links, password recovery links and Google OAuth (once enabled). See
> `src/services/backend/appwriteBackend.ts`.
>
> **What still needs building:** the marketplace data methods. In production mode they currently
> fail safely with "The Cultgig marketplace backend isn't connected yet" — they never fall back to
> demo data.

---

## 1. Create the project

1. Create a project in the Appwrite Console (Cloud or self-hosted).
2. **Settings → Platforms → Add platform → Web.** Add `localhost` and your production domain
   (`www.cultgig.com`) and every Vercel preview domain you use.
3. Copy the **API endpoint** and **Project ID** into `.env`:
   ```
   VITE_APPWRITE_ENDPOINT=https://<region>.cloud.appwrite.io/v1
   VITE_APPWRITE_PROJECT_ID=<project id>
   ```

## 2. Authentication

1. **Auth → Settings:** enable *Email/Password*. Set password length ≥ 8 and enable password
   dictionary/history checks.
2. **Auth → Security:** enable session limits and set a sensible session length (e.g. 30 days).
3. **Messaging → SMTP (or Settings → SMTP):** add your SMTP provider so verification and recovery
   emails are delivered. Send a test email before you rely on it.
4. Email templates: customise the *Verification* and *Password recovery* templates. The app expects
   the links to land on `https://<domain>/verify-email` and `https://<domain>/reset-password`
   (these URLs are passed by the app automatically).
5. **Google sign-in:** see `docs/INTEGRATIONS.md` → Google OAuth. Then set
   `VITE_GOOGLE_OAUTH_ENABLED=true`.

## 3. Database and TablesDB tables

Reuse the existing Appwrite database **`cultgigdb`** (ID: **`cultgigdb-waitlist`**). The
`Waitlist` and `contacts` tables contain existing user data; do not create another database,
or delete, rename, or modify those tables. The setup script only creates or completes the Cultgig
tables declared in `scripts/appwrite/schema.ts`, using the supported TablesDB API.

The table schema is declared in `scripts/appwrite/schema.ts` and mirrors
`src/types/marketplace.ts`. Set these server-only variables in `.env.local` before provisioning:

```
APPWRITE_ENDPOINT=https://<region>.cloud.appwrite.io/v1
APPWRITE_PROJECT_ID=<project id>
APPWRITE_API_KEY=<server API key>
APPWRITE_DATABASE_ID=cultgigdb-waitlist
```

Never prefix the API key with `VITE_` or commit `.env.local`. Give this key only these
TablesDB scopes:

- `databases.read`
- `tables.read`, `tables.write`
- `columns.read`, `columns.write`
- `indexes.read`, `indexes.write`

Do not grant or request any legacy Collections API scope. From the project root, run:

```sh
npm run appwrite:setup
```

The script reuses the existing database; it never creates or deletes a database. It provisions the
declared Cultgig tables, columns and indexes, enables row security, and leaves table-level
permissions empty. It does not touch `Waitlist` or `contacts`; existing data is preserved.
Documents receive no permissions from this setup; trusted Functions must assign any necessary
row read permissions. It is safe to run again; when no changes are needed it prints `up to date`.
The script prints the database and table IDs for the environment.

Verify the provisioned schema and table permissions with:

```sh
npm run appwrite:check
```

Only Appwrite Functions should write marketplace documents. Functions may grant narrowly scoped
document read permissions where needed; never grant participant read access to `messageOriginals`.

## 4. Storage

Create a bucket for portfolio media and copy its ID to `VITE_APPWRITE_STORAGE_BUCKET_ID`:
- Maximum file size: 10 MB. Allowed extensions: `jpg`, `jpeg`, `png`, `webp`.
- Enable antivirus scanning and encryption.
- Permissions: create for signed-in users, read for `any` (portfolio is public), update/delete for
  the file's owner.

## 5. Functions (the trusted backend)

Privileged state changes must run in Appwrite Functions so a modified browser can't bypass the
rules. The rules are already written and unit-tested as pure TypeScript in `src/domain/` — reuse
them inside the Functions.

| Function | Uses | What it must enforce |
|---|---|---|
| `onboarding` | — | set roles/onboarding state on the `users` document |
| `gigs` | `src/domain/gigs.ts` | ownership, `validateGigForPublish`, `assertGigTransition` |
| `applications` | `assertCanApply`, `assertApplicationTransition` | one application per artist per gig, deadlines, gig owner actions |
| `conversations` | `src/domain/proposals.ts` | participants only, blocked users, start inquiry |
| `proposals` | `createProposal`, `respondToProposal`, `withdrawProposal` | append-only versions, one pending at a time, exact-version acceptance, no self-acceptance, expiry — and **create the booking in the same transaction** |
| `bookings` | `src/domain/bookings.ts` | `assertTransition` by participant role; `system` transitions only from webhooks/admin |
| `payments` | see `docs/INTEGRATIONS.md` | server-computed amounts, idempotent orders, signed webhook verification |
| `reviews` | — | reviewer is the client of a *completed* booking, one per booking |
| `notifications` | — | fan-out of in-app + email notifications respecting preferences |

Give Functions an API key with only the scopes they need. The current snapshot read path requires
`databases.read`, `tables.read`, `rows.read`, and `users.read`; mutation handlers also need
`rows.write`. Store keys in **Function variables**, never in `VITE_*`. Add rate limits on support
tickets, messages, inquiries and reports.

The `cultgig-api` Function is a Node 22 TypeScript backend. Its `snapshot` action returns published
marketplace data publicly and adds only the signed-in viewer's own private data. It trusts caller
identity only from Appwrite's `x-appwrite-user-id` header. It uses the Function API key from
environment variables, with Appwrite's runtime-provided `x-appwrite-key` as a fallback. Provision
the schema, including `clientProfiles` and `savedArtists`, with `npm run appwrite:setup`.

Account roles and onboarding state are stored only in the server-owned `users` row, never in
editable Appwrite account preferences. `bootstrapUser` creates the user and default settings
idempotently; `setActiveRole` can only select an enabled role; `addRole` is the only way to enable
the second role. `updateAccount` validates profile fields on the server, and only a valid
`saveArtistOnboarding` request from an account with the artist role can change artist onboarding
state. First-time Google sign-ins are bootstrapped as clients and can choose another role from
`/onboarding`.

The CLI configuration is in `appwrite.config.json`. `npm run fn:deploy` synchronizes the shared
domain/types, then runs `appwrite push functions`; deployment compiles TypeScript to JavaScript.
`npm run verify` checks that the committed shared copies match `src/domain/` and `src/types/`.

## 6. Connect the app

1. Implement the `MarketplaceApi` methods in `src/services/backend/appwriteBackend.ts` by calling your
   Functions (`functions.createExecution`) and reading permitted rows through TablesDB
   (`tablesDB.listRows`).
   `snapshot()` should return only what the signed-in user may see — the same shape the demo backend
   returns.
2. Set `VITE_APP_MODE=production` and all Appwrite variables in Vercel → Project → Environment
   Variables.
3. Open `/system/readiness` on the deployment to confirm every item is configured.
4. Test permissions with two real accounts: each must be unable to read the other's conversations,
   bookings and notifications (the demo test suite in `src/services/backend/*.test.ts` lists the cases).

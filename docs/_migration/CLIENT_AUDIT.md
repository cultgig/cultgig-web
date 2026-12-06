# Client-side audit (read-only)

Date: 2026-12-06. Source of truth: the code as it stands. No files were changed other than this one. Line numbers refer to `server/src/rpc/registry.ts` unless stated.

## 1. Actions whose handler is `unavailable`

`unavailable()` (line 431) throws `DomainError("not_configured")`. Eleven action definitions use it. Three of them are stubbed only after an ownership check, so they already authorise correctly and just lack the real work.

| Action | Line | Roles | Input schema | What the client side needs |
|---|---|---|---|---|
| `updateSettings` | 1054 | `[]` (any signed-in user) | `{ patch: { notifications?: {email,messages,proposals,bookings,marketing,eventReminders}; profileVisibility?: "public"\|"hidden"; showCityOnProfile?: boolean; blockedUserIds?: string[≤500] } }` | Persist per-user settings. Clients need the notification toggles and block list. Role-less, so one implementation serves both sides. |
| `requestDeactivation` | 1075 | `[]` | none | Let a client pause or deactivate their account. Needs a rule for open bookings and gigs. |
| `saveArtistOnboarding` | 1082 | `artist` | `{ input: record, complete: boolean }` | Artist-only, **not a client need**. The artist side is called complete but this is still a stub (the artist flow uses `saveOnboardingStep` / `completeOnboarding`). Confirm it is dead. |
| `saveClientOnboarding` | 1158 | `client` | `{ input: record(≤50 keys, ≤50 KB), complete: boolean }` | Save the client's onboarding (personal: name, phone, city; profile: event types, budget and similar). Needs a ClientProfile model, which does not exist in `models/Marketplace.ts`. |
| `setUnavailableDates` | 1314 | `artist` | `{ dates: date[≤366] }` | Artist-only, not a client need. Legacy; `blockDates` and `unblockDates` cover it. Ownership is checked first. |
| `toggleSavedArtist` | 1324 | `client` | `{ artistProfileId }` | Save or unsave an artist for the shortlist. Needs a `SavedArtist` model, which does not exist (only `SavedGig`). Returns the new boolean. |
| `saveGig` (draft branch) | 1331 | `artist`, `client` | union of `{ gigId }` (artist save, implemented) or `{ input: gigDraftInput, options: { gigId?, publish } }` | Create or update a client's gig and optionally publish it. Ownership is checked when `gigId` is given. This is the core of "post a gig". |
| `setGigStatus` | 1343 | `client` | `{ gigId, status: draft\|open\|paused\|filled\|closed }` | Pause, fill or close a gig. Ownership is checked first. Needs a transition table. |
| `setApplicationStatus` | 1379 | `client` | `{ applicationId, status: shortlisted\|declined }` | Shortlist or decline an applicant. Ownership via the gig is checked first. Should notify the artist. |
| `openApplicationConversation` | 1394 | `artist`, `client` | `{ applicationId }` | Open or find the chat for an application and return its id. Ownership is checked first. Must reuse the existing conversation find-or-create used by `createInquiry`. |
| `createSupportTicket` | 1695 | `[]` | `{ issueType, bookingReference, name, email, message }` | Store a ticket and notify staff. Used by the public Support page. There is no `SupportTicket` model. |

Related: `saveGig` is registered once but has two branches, so the artist branch works and the client branch does not.

## 2. `MarketplaceApi` and `AuthApi`: what the client side calls

Status key: **implemented** = real server handler. **stub** = registered but `unavailable`. **missing** = no server action. "demo-only" means the real API client deliberately refuses it (`apiBackend.ts`).

### AuthApi (all methods are shared with the artist side)
`getSessionUser` is implemented (RPC). `signUp`, `signIn`, `signInWithGoogle`, `completeOAuth`, `signOut`, `requestEmailVerification`, `confirmEmailVerification`, `requestPasswordReset` and `resetPassword` go through Clerk, not the RPC registry. In production they are handled by the auth provider, not by our server. `signInAsDemoUser` is demo-only.

### MarketplaceApi, used by the client side

| Method | Status | Note |
|---|---|---|
| `snapshot` | implemented | Everything client pages read today. See sections 3 and 4. |
| `me`, `acceptTerms`, `deleteAccount`, `addRole`, `setActiveRole`, `updateAccount`, `setContactPhone`, `exportMyData` | implemented | Role-less. |
| `updateSettings`, `requestDeactivation` | **stub** | See section 1. |
| `saveClientOnboarding` | **stub** | |
| `getOnboarding`, `saveOnboardingStep`, `completeOnboarding` | implemented, **artist role only** | A client cannot call them. Client onboarding needs its own path or a role branch. |
| `getPublicArtist` (slug) | implemented (public) | Used by the artist profile page. |
| `getPublicAvailability` | implemented (public) | Used in Messages and the profile. |
| `toggleSavedArtist` | **stub** | |
| `saveGig` (client branch), `setGigStatus` | **stub** | |
| `setApplicationStatus`, `openApplicationConversation` | **stub** | |
| `getApplication` | implemented (`artist`, `client`) | |
| `createInquiry` | implemented (`client`) | |
| `listConversations`, `getMessages`, `sendMessage`, `markConversationRead`, `blockConversation` | implemented | |
| `sendProposal`, `respondToProposal`, `withdrawProposal` | implemented | Both roles. |
| `listMyBookings`, `getBooking`, `cancelBooking`, `reportProblem`, `transitionBooking`, `openDispute`, `respondToDispute` | implemented | Both roles. |
| `createPaymentOrder` | implemented (`client`) | |
| `verifyPayment` | implemented as REST `POST /payments/verify`, not an RPC action | Listed as non-RPC at line 1725. |
| `confirmBookingWithoutPayment` | demo-only | The API client throws `notConfigured`. |
| `submitReview` | implemented (`client`) | |
| `listNotifications`, `markNotificationRead`, `markAllRead`, `markAllNotificationsRead`, `updateNotificationPrefs` | implemented | Role-less. |
| `report`, `createSupportTicket` | `report` implemented, `createSupportTicket` **stub** | |
| `blockUser` | implemented but **artist role only** | A client cannot block a user, although `blockConversation` works for both. |

Present in `types.ts` but with **no client counterpart (missing)** for what the client UI needs:

| Needed by client | Status |
|---|---|
| Server-side artist search / discovery (filters, cursor) | **missing**. No method in `MarketplaceApi` and no action. |
| Saved artists list (paginated, public projection) | **missing**. Today derived from `snapshot.savedArtistIds`, which the server always returns as `[]`. |
| List the client's own gigs (paginated) | **missing**. `listOpenGigs` and `getGig` are `artist` only. Client gigs come from the snapshot. |
| List applicants for one gig (paginated) | **missing**. `listMyApplications` is `artist` only. Client applications come from the snapshot (limit 50). |
| List the client's own inquiries | **missing**. `listMyInquiries` is `artist` only. |
| Client dashboard summary | **missing**. `getArtistDashboard` is `artist` only. |
| Client reviews given / pending reviews | **missing**. `listMyReviews` is `artist` only. |
| Client payment history (payments and refunds per booking) | **missing**. `getEarningsSummary`, `listEarnings` and the payout methods are artist-only. The client page reads `booking.grossAmountPaise` from the snapshot. |
| `getMyClientProfile` | **missing**. No ClientProfile model. |

## 3. Pages

Line counts exclude test files. "Snapshot" means `useMarketplace()` arrays loaded by `snapshot()`. "Direct" means a call through `backend.market.*` or `run((b) => b.market.*)`.

### src/pages/client (7 files, 805 lines)

| Page | Lines | Data source | Placeholder or contradicting copy |
|---|---|---|---|
| ClientDashboardPage | 112 | Snapshot only (`gigs, applications, conversations, bookings, artists, savedArtistIds`) | No placeholder. Saved-artists block is always empty because the server returns `savedArtistIds: []`. |
| ClientGigsPage | 63 | Snapshot (`gigs, applications, viewer`) | Fine. Capped at the snapshot's 50 client gigs. |
| ClientGigDetailPage | 237 | Snapshot for reads; direct calls to `openApplicationConversation`, `setGigStatus`, `setApplicationStatus` | Actions fail with "not available yet" because three handlers are stubs. |
| ClientGigEditorPage | 256 | Snapshot to load the gig; direct `saveGig` | Saving fails: client branch is a stub. |
| ClientApplicationsPage | 58 | Snapshot (`applications, gigs, artists`) | Fine. Capped at 50. |
| ClientPaymentsPage | 53 | Snapshot (`bookings`, filtered by client in the browser) | **Contradicts the live product.** Banner says "No payments have been processed through Cultgig. Online checkout opens after a marketplace payment provider approves the platform. Until then this page lists agreed amounts only." Razorpay is wired, so this must go. It also shows only `grossAmountPaise` ("Agreed amount") and not `feeSnapshot.clientTotalPaise`, which is what the client pays. |
| ClientSavedArtistsPage | 24 | Snapshot (`artists.filter(savedArtistIds)`) | Always empty. Its "have hidden their profile" count is wrong, since it would count every saved id absent from the 200-profile snapshot, not only hidden ones. |

### src/pages/public (client-facing)

| Page | Lines | Data source | Copy to review |
|---|---|---|---|
| ExplorePage | 252 | Snapshot (`artists, reviews`), then `filterArtists()` in the browser | Works only for the first 200 published artists. Past that, artists silently vanish. |
| ArtistProfilePage | 510 | Direct `getPublicArtist(slug, cursor)`, falls back to the snapshot artist | Shows `DemoBadge` for sample data. Fine. |
| HomePage | 343 | Snapshot (`artists`) | Hero shows a "Sample offer" card (line 332). It is labelled, so acceptable. FAQ line 289 refers to payments in general terms. |
| CategoriesPages | 151 | Snapshot (`artists, gigs`) | Capped by the snapshot as well. |
| MarketingPages | 469 | Static | **Contradicts the live product**: line 254 "Online booking checkout activates only after payment-provider approval"; line 244 "Any future platform or payment processing fees will be disclosed…"; line 269 payment disclosures "prior to commercial launch". |
| LegalPages | 275 | Static | Several sections say "draft placeholder" (lines 38, 120, 237), "Placeholder details must be confirmed before launch" (189). The payments-and-fees page (line 210) says "intended to work". Needs legal review, not a code fix. |
| SupportPage | 119 | Snapshot (`supportTickets`) plus direct `createSupportTicket` | The submit is a stub on the server. Copy is correct for demo mode only. |
| AccessibilityPage | 32 | Static | None found. |

### src/pages/shared (used by both roles)

| Page | Lines | Data source | Copy to review |
|---|---|---|---|
| BookingsPages | 278 | Direct `listMyBookings` (cursor and month), seeded from the snapshot | Fine. |
| BookingDetailPage | 401 | Direct `getBooking`; actions via `run` | Line 149 "Booking confirmed (demo, unpaid)" is demo-only and gated. |
| CheckoutPages | 119 | Direct `getBooking`; `createPaymentOrder` via `api: backend.market` | **Contradicts the live product** when `canPayOnline` is false: "Online payment isn't available yet. Checkout stays off until a payment provider approves the platform." `canPayOnline` depends on `VITE_PAYMENTS_ENABLED === "true"` and not demo mode, so the banner is correct only if that flag is off. Reword it to say checkout is switched off, not "awaiting approval". |
| MessagesPage | 695 | Snapshot (`conversations`), direct `getMessages`, `getPublicAvailability`, `sendMessage`, proposals | Fine. |
| NotificationsPage | 106 | Snapshot (`notifications`, limit 100) | Fine. |
| SettingsPage | 253 | Snapshot (`settings`, `notificationPrefs`); direct `updateAccount`, `updateSettings`, `setActiveRole`, `exportMyData` | The privacy toggles call `updateSettings`, which is a stub. |
| AdminEmailQuotaPage | 56 | Direct | Admin only. |
| ReadinessPage | 39 | Static | Developer page. |
| ConfigurationErrorPage | 23 | Static | Developer page. |

## 4. Snapshot cost (`server/src/modules/snapshot.ts`, `buildSnapshot`)

One call to `buildSnapshot` runs the following. "Discovery" marks queries that exist only to feed the browser's artist list (ExplorePage, CategoriesPages, HomePage, `filterArtists.ts`).

| # | Query (line) | Limit | Discovery only? |
|---|---|---|---|
| 1 | `UserModel.findOne` for the viewer (407) | 1 | No |
| 2 | `ArtistProfile.find({status:"published"})` (415) | **200** | **Yes** |
| 3 | `ArtistProfile.find({userId})` own profile (417) | 1 | No (artist side) |
| 4 | Open gigs `Gig.find({status:"open"})` (419) | 50 | Artist feed. Skipped for `role === "client"`. |
| 5 | Own gigs `Gig.find({clientId})` (425) | 50 | No (client). |
| 6 | `Conversation.find({participants})` (429) | 100 | No |
| 7 | `Booking.find(...)` (431) | 50 | No |
| 8 | `Notification.find({userId})` (438) | 100 | No |
| 9 | `Review.find(...)` (440) | **500** | **Mostly.** `filterArtists` uses reviews only to compute ratings; the profile already stores `ratingAvg` and `ratingCount`. |
| 10 | `Notification.countDocuments` (444) | n/a | No |
| 11 | `Application.find(...)` (467) | 50 | No |
| 12 | Context gigs, inquiries, bookings by id (482-484) | **none** (bounded only by the ids gathered above) | No |
| 13 | Linked inquiries and booking gigs by id (493, 500) | **none** | No |
| 14 | Related `ArtistProfile.find({$or})` (515) | 500 | No (names on threads and applications) |
| 15 | `UserModel.find({_id:$in})` (541) | 3,000 | Partly: the 200 profiles' owner users. |
| 16 | `Service.find({artistId:$in, isActive})` (548) | **10,000** | **Yes** (price filter and cards). |
| 17 | `PortfolioItem.find({artistId:$in, status:"active"})` (549) | **20,000** | **Yes** (cards and covers). |
| 18 | `BlockedDate.find({artistId:$in, date≥today})` (550) | **20,000** | **Yes** (`availableOn` filter). |
| 19 | `Message.aggregate` last message per conversation (602) | one per conversation (≤100) | No |
| 20 | `Offer.find({bookingId:$in})` (612) | 10,000 | No |
| 21 | Version probe in `latestSnapshotVersion`: about 10 `findOne` timestamp queries plus one `aggregate` (358-395) and the published-profile id query (343, limit 200) | 1 each, 200 for the id list | Query 343 is discovery. |

Roughly 25 operations per snapshot, sequential in waves. Queries 2, 9 (largely), 16, 17, 18 and 343 exist for browser-side discovery. Those are about six of the heaviest reads, and the three list queries behind them can each return 10,000 to 20,000 documents. Rule 3 says the snapshot must not grow; removing these would shrink it, but `ExplorePage`, `HomePage`, `CategoriesPages`, `ClientSavedArtistsPage` and `ClientApplicationsPage` all depend on `snapshot.artists` today, so they must move to server calls first.

Other findings:
- `savedArtistIds` is hard-coded `[]` in four places (828, 842, 852, 863). Nothing reads saved artists from the database.
- Queries 12 and 13 have no `.limit()`. They are bounded indirectly, but rule 4 says to cap every `find()`.
- There is no `limit` on `Gig.find({_id:$in})` for context gigs.

## 5. Indexes (`server/src/models/Marketplace.ts`)

**artistProfiles** (lines 124-127)
- `{userId:1}` unique
- `{slug:1}` unique
- `{razorpayLinkedAccountId:1}` sparse
- `{status:1, _id:1}`

**gigs** (249-253)
- `{status, category, city, eventDate}`
- `{status, expiresAt, createdAt:-1, _id:-1}`
- `{status, expiresAt, eventDate, createdAt:-1, _id:-1}`
- `{title:"text"}`
- `{status, expiresAt, budgetMaxPaise:-1, createdAt:-1, _id:-1}`
- **No index on `clientId`.** The client's "my gigs" query (snapshot 425) and `assertOwnsGig` cannot use one.

**applications** (274-278)
- `{artistId, coverNoteHash, createdAt:-1}`
- `{gigId, artistId}` unique
- `{gigId, status}`
- `{artistId, status, createdAt:-1, _id:-1}`
- `{artistId, createdAt:-1, _id:-1}`
- Missing: `{gigId, createdAt:-1, _id:-1}` for a paginated applicant list on one gig.

**bookings** (492-501)
- `{clientId, status, eventStartsAt}`
- `{artistId, status, eventStartsAt}`
- `{gigId}`, `{status,_id}`, `{applicationId}`
- `{status, awaitingPaymentUntil}`, `{status, eventStartsAt}`, `{status, completionDueAt}`
- `{status, paymentStatus, payoutReleasableAt, completedAt}`
- `{artistId, "cancellation.at"}` partial
- Adequate for client listing. Snapshot sorts by `createdAt` and `_id` though, which none of these cover.

**savedArtists**: does not exist. No model, collection or index. (`savedGigs` exists: `{artistId, gigId}` unique and `{artistId, createdAt:-1}`.)

**Missing for server-side artist search** (status, city, category, price, rating)
`artistProfiles` has only `{status, _id}`. Fields available on the profile: `city`, `serviceCities`, `primaryCategory`, `secondaryCategories`, `ratingAvg`, `ratingCount`, `completedBookings`, `experienceYears`, `artistFormat`, `publishedAt`. There is **no price field on the profile**. Price lives on `services` (`pricePaise`, `basePricePaise`, `isActive`; index `{artistId, isActive}` only).

Suggested indexes, to be confirmed against real queries:
1. `{status, primaryCategory, city, ratingAvg:-1, _id:-1}` for the main filter and rating sort.
2. `{status, city, ratingAvg:-1, _id:-1}` when no category is chosen.
3. `{status, publishedAt:-1, _id:-1}` for the default "newest" order and cursor.
4. `{status, secondaryCategories:1}` (multikey) if secondary categories count as a match.
5. A denormalised `startingPricePaise` on the profile, maintained when services change, plus `{status, startingPricePaise, _id}`. Without it a price filter needs a join into `services` per page, which breaks rule 4.
6. A text index or a normalised search field for name, tagline and bio if `q` is supported.
7. `{artistId, date}` already exists on blockedDates (as part of a unique compound), so an availability filter can use it, but only per page of candidates.
8. `gigs {clientId, createdAt:-1, _id:-1}` and `applications {gigId, createdAt:-1, _id:-1}` for the client lists above.
9. `savedArtists {clientId, artistId}` unique and `{clientId, createdAt:-1, _id:-1}` once the model exists.

Per memory note, the production index sync has not been run and Atlas blocked this machine, so none of the above is confirmed to exist in production. Mongoose `index()` declarations are code only.

## 6. Dependencies

| Package | In `package.json`? | Notes |
|---|---|---|
| react-hook-form | **No** | Not installed anywhere (`node_modules` has none). |
| @tanstack/react-query | **No** | Only `@tanstack/query-core@5.108.5` is present, pulled in by `@clerk/react` through `@clerk/shared`. `react-query` itself is absent. |
| @tanstack/react-virtual | **No** | Not installed. |
| date-fns | **No (transitive only)** | `date-fns@4.4.0` arrives through `react-day-picker@10.0.2`. Not declared, so importing it would work by accident and could break on an upgrade. Declare it if used. |

`zod` is in `server/package.json` (`^4.6.7`). The frontend `package.json` has no form or data-fetching library; pages use `useState` and `useMarketplace().run`.

## Summary of what blocks the client side

1. Six client-facing actions are stubs with real ownership checks already in place: `saveGig` (client branch), `setGigStatus`, `setApplicationStatus`, `openApplicationConversation`, `toggleSavedArtist`, `saveClientOnboarding`. Three more affect both sides: `updateSettings`, `requestDeactivation`, `createSupportTicket`.
2. Artist discovery is entirely in the browser and capped at 200 published artists. No search action, no profile price field and no matching indexes exist.
3. No `SavedArtist` or `ClientProfile` model exists.
4. Client lists (gigs, applicants, saved, inquiries, reviews, payments) have no paginated actions. They all read the 50-item snapshot.
5. `ClientPaymentsPage`, `MarketingPages` (lines 244, 254, 269) and the `CheckoutPages` banner say payments are not live.
6. `onboarding` actions and `blockUser` are artist-only and need a client role branch.
7. `gigs.clientId` has no index.

# Visual and quality pass: artist screens

Date: 5 December 2026. Branch: `feat/marketplace-rebuild`.

## Summary

- The artist screens now pass the automated accessibility, responsive and behaviour checks at the
  widths listed below. Baseline screenshots are committed.
- Initial JavaScript is **230.9 KB gzip** (target: under 250 KB).
- Lighthouse performance on the public profile is **92** when served over HTTP/2 with Brotli, as a
  production host serves it, but only **73–76** on the local `vite preview` server (target: 85).
  It has not been measured on the live site.
- Automated checks cover only part of WCAG 2.2 AA. See "Not verified" before calling this done.

## What was checked

33 screens in demo mode with a fixed clock (23 November 2026): sign-in, sign-up, role chooser
(onboarding step 1), onboarding steps 2–8, dashboard, profile, profile edit, portfolio, services,
availability, gigs, gig detail, applications, proposals, bookings, booking detail, reviews,
earnings, payout set-up, messages, a message thread, notifications, settings, public profile, terms,
privacy and 404. The list is in `e2e/support.ts`.

**Design reference.** No Figma file was found in the repository, so screens were compared with the
existing demo screens and `DESIGN.md`. The live home page (cultgig.com) was compared by its
computed styles: same fonts, brand colour and heading size. Signed-in live screens were not
compared.

## 1. Token audit

| Before | After |
| --- | --- |
| Font sizes in px or rem (8.8px to 32px) | Named sizes `micro`, `compact`, `emphasis`, `wordmark`, `figure` in `tailwind.config.ts` |
| Classes that did not exist, so rendered unstyled: `text-danger`, `border-danger`, `text-ink-tertiary`, `status-danger`, `bg-brand-soft` | Real tokens. Some error messages had been showing in ordinary text colour |
| `bg-black/70`, `bg-black/80`, `text-white` | `overlay-scrim` (new), `overlay-40`, `ink-inverse` |
| Calendar day markers and booking labels under 9px | 11px |

No hardcoded hex colours were found in components. `scripts/check-design-tokens.mjs` now runs in
`npm run lint` and fails on hex or `rgb()` colours, default palette colours, arbitrary font sizes,
off-scale shadows and undefined token classes.

**Not mapped to tokens** (layout dimensions with no token to map to):

- Grid column templates, for example `lg:grid-cols-[1fr_320px]`.
- Viewport-relative heights (`max-h-[92vh]`, `min-h-[calc(100vh-64px)]`) and the message pane height.
- Image aspect ratios and hover scales.
- Fixed widths for menus, drawers, carousel cards and minimum table widths.
- Positioning offsets such as `top-[calc(var(--header-height)+16px)]` and `left-[9px]`.
- Values inside shadcn and Radix primitives (CSS variables, 1px separators, dialog animation
  offsets, one `tracking-[-0.01em]` on card titles).
- `src/features/auth/clerkTheme.ts`: Clerk's appearance API takes CSS values (15px, 14px).

## 2. States

| State | What is in place now |
| --- | --- |
| Loading | Skeletons. Added one for the availability calendar. The app shows a header shell instead of a blank page while starting |
| Empty | Existing empty states kept. A few small panels have a sentence but no button of their own ("Upcoming bookings" on availability, "Nothing waiting on you" on proposals) |
| Error | Shared `ErrorState` with a retry on services, portfolio, gig detail, availability, booking detail and public profile. A failed message poll now says so (it was silent) |
| Offline | New banner, announced to screen readers |
| Disabled | Existing component styles; not re-audited screen by screen |
| Crash | The error boundary now sits inside the workspace layout too, so navigation stays. It words offline failures differently and links to support |

404 now has its own page title and a `main` landmark.

## 3. Responsive

Checked at 360, 390, 768, 1024 and 1440: no sideways scroll on any screen. At 360 with touch,
controls are at least 44px (calendar days: 44px tall and at least 40px wide, since seven share a
row; links inside a sentence are exempt).

Fixed:

- Buttons, inputs, tabs, checkboxes, switches, header icons and small text actions were under 44px.
- Service and proposal cards squeezed titles to a few letters a line.
- The profile-edit save bar covered the bottom navigation.
- The message composer had a large drop zone; it is now an "Attach images" button.
- The message pane now accounts for the bottom navigation.
- With the keyboard up, the bottom navigation hides and the page resizes
  (`interactive-widget=resizes-content`).

## 4. Accessibility

`@axe-core/playwright` runs on every screen at 360 and 1440: **no serious or critical findings**.

| Before | After |
| --- | --- |
| Secondary text below 4.5:1 on tinted surfaces (24 screens) | `#72726E` → `#62625E` (4.9:1 or better on the surfaces it sits on); `DESIGN.md` updated |
| Availability calendar had a grid without rows | One grid with real rows |
| Unlabelled file inputs on profile edit | Labelled |
| Calendar day names did not contain the visible number | Fixed |
| Privacy table could not be scrolled by keyboard | Focusable, labelled region |
| Inline links told apart by colour only | Underlined |
| Errors not linked to inputs | `Field` sets `aria-describedby`, `aria-invalid` and `aria-required` |
| Dialogs opened without a trigger lost focus on close | Focus returns to whatever opened them |
| Message thread had no visible `h1` on phones | Kept for screen readers |

Behaviour tests (`e2e/behaviour.spec.ts`) cover the skip link, visible focus, dialog focus trap and
return, error linking, the offline notice, a failed screen and the analytics notice.
Reduced motion was already handled in `globals.css`.

## 5. Performance

| Measure | Before | After |
| --- | --- | --- |
| Initial JavaScript, gzip | 397.6 KB | 230.9 KB |
| Heading font (Latin) | 77 KB | 39 KB (weight 600 only, optical sizing kept) |
| Bundled photos | 3.1 MB | 1.7 MB (re-encoded, narrower) |
| Unused dependencies removed | | `@clerk/express`, `@clerk/react`, `cloudinary`, `date-fns`, `razorpay`, `zustand`, `@fontsource-variable/bricolage-grotesque` |

How: analytics loads after the first screen, the calendar loads when opened, the home page is split
out, two fonts are preloaded, our Cloudinary images are requested at the width shown, and images
carry `width` and `height`.

`npm run build:report` writes `reports/bundle.html` and fails if initial JavaScript passes 250 KB.

**Lighthouse 12, mobile, public profile, demo build, three runs each**

| Server | Performance | Accessibility | Best practices | SEO | LCP | CLS |
| --- | --- | --- | --- | --- | --- | --- |
| HTTP/2 + Brotli (local stand-in for production) | 92 | 100 | 100 | 100 | 3.1–3.2 s | 0.001 |
| `vite preview` (HTTP/1.1 + gzip) | 73–76 | 100 | 100 | 100 | 5.3 s | 0.001–0.003 |

The first measurement in this pass, before the performance work, was 69 on `vite preview`.
LCP is above the 2.5 s "good" line even in the better case: the cover image can only be requested
after the app and the profile data have loaded. Fixing that means pre-rendering public profiles.
`depcheck` still lists `@fontsource/poppins`, `autoprefixer` and `postcss`; they are used from CSS
and the PostCSS config.

## 6. Copy

- Dates read "12 Mar 2027, Fri", including older timestamps. Relative times ("14 h ago") and compact
  date tiles are unchanged.
- Money uses ₹ with Indian grouping (already true).
- "Retry" → "Try again"; "Load more" says what it loads; load and save errors say what to do next.
- Copy was checked by searching for patterns, not by reading every string.

## 7. Visual baselines

66 screenshots (33 screens at 360 and 1440) in `e2e/__screenshots__/`.

- They are Linux Chromium renders; the test skips on other systems. A CI machine with different
  font rendering may need its own baselines. These tests are not in the CI workflow yet.
- After a deliberate change use `npx playwright test visual --update-snapshots=all` and look at the
  images. The default update mode keeps near-matches, which can leave stale baselines.
- Full-page captures draw fixed bars part-way down the page. That is a capture effect.

## Changes you might notice

- The analytics question is now a strip under the header, not a floating card. The card covered the
  mobile navigation, composer and save bar.
- The demo-mode button sits at the end of the page on small screens. Production never shows it.
- Dialog backdrops are lighter (80% black → 40%, the existing token).
- Earnings and gig date filters use the product's date picker, and the earnings status filter uses
  the product's select.
- Public profile actions sit side by side on phones.

## Remaining deviations

- Native `<select>` remains in the service editor, inquiry decline, portfolio and offer forms; time
  fields are native.
- Some loading placeholders are local blocks rather than the shared skeleton component.
- The demo build has about 0 earnings, reviews and gig matches for the sample artists, so several
  baselines show empty states. Populated tables and lists have less visual coverage.

## Not verified

- **Clerk's real sign-in and sign-up widget.** Demo mode shows sample accounts instead.
- Production mode against the API: network loading, errors and uploads in a browser.
- A real phone's on-screen keyboard, and any screen reader.
- Dialog, sheet and error states are not all covered by axe, which ran on each screen as loaded.
- Client and admin screens: they share the changed components but were not reviewed here.
- The six other legal pages (same component as terms and privacy) and the configuration error page.

## Running the checks

```sh
npm run typecheck && npm run lint && npm test && npm run build
npx playwright install chromium   # first time only
npx playwright test
npm run build:report
```

Last run: typecheck and lint passed, 298 unit tests, 238 browser tests; server lint, 386 tests and
build passed; `npm audit --omit=dev` found no vulnerabilities.

---

# Quality pass: client and public screens

Date: 6 December 2026. Same method as the artist pass above: demo mode, fixed clock, Chromium.

## Summary

- 81 screens now pass axe (no serious or critical findings), the five-width overflow check, the
  44px touch-target check and the "bars don't cover the page end" check. **592 browser tests pass**,
  593 unit tests pass, typecheck and lint pass.
- Initial JavaScript is **237.5 KB gzip** without the PostHog upload and **241.6 KB** with the
  production `.env` (limit 250 KB; it was 230.9 KB before this pass and 249.5 KB midway, see 5).
- Lighthouse mobile on a category page and an artist profile, served over HTTP/2 with Brotli on this
  machine: Performance 93–96, Accessibility 100, Best Practices 100, SEO 100.
- **Not done: Lighthouse on a Vercel preview deployment.** Creating a deployment publishes the
  build, so I did not do it. The numbers above are the local stand-in used in the artist pass and
  are not a production measurement.

## What was checked

The 33 artist-pass screens plus 48 added in `e2e/support.ts`: client sign-up, role chooser, client
onboarding, dashboard, explore (with filters), public profile, saved artists with compare, the gig
form, my gigs, gig detail, applications inbox, offer thread, messages, bookings, booking detail,
checkout, three payment states, receipt, reviews, notifications, settings tabs, support (signed
out and in), category pages, home (signed out and in), the legal pages, 404. `e2e/client-flows.spec.ts`
adds 12 behaviour tests: focus order through the four gig steps and onboarding, focus after a failed
Next, the live regions, and focus returning after dialogs.

## 1. Token audit

| Before | After |
| --- | --- |
| `min-h-[calc(100vh-64px)]` on four auth and onboarding pages (header height typed in by hand, and `vh` jumps with the phone address bar) | `min-h-[calc(100dvh-var(--header-height))]` |
| No hex, `rgb()`, palette colours, arbitrary font sizes or off-scale shadows in client or public code | Unchanged. `npm run lint` enforces it |

**Not mapped** (same list as the artist pass, plus): `aspect-[4/3]`, `aspect-[16/9]`, `aspect-[16/10]`;
`grid-cols-[…340px]`; `max-h-[70vh]`; `p-[1px]`; `clerkTheme.ts` pixel values.

**Reuse.** Billing and Compare use the shared `SectionCard`, `ErrorState`, `ListSkeleton` and
`Skeleton`. I did not do a card-by-card comparison of client screens against the artist side, so
some near-duplicate cards (for example applicant cards and the artist's application cards) may remain.

## 2. States

| Screen | Before | After |
| --- | --- | --- |
| Billing (payments) | No loading or error state; blank while loading | Skeleton, error with retry, cards on phones |
| Notifications | Same | Skeleton, error with retry |
| Compare | Table only, off-screen on phones | Cards under 768px, table above; date shown as "12 Mar 2027, Fri" |
| Gig form, checkout, support | Could be submitted offline and failed afterwards | Disabled when offline, with a line saying what to do |
| Categories index | Counts said "Artists joining soon" even when the counts failed to load | Blank if unknown, "No artists listed yet" if zero |
| Route crash | One boundary per workspace, reset on navigation | Unchanged (resets by path) |

Disabled states were checked on the buttons above only, not on every control.

## 3. Responsive

All 81 screens: no sideways scroll at 360, 390, 768, 1024 and 1440; touch targets at 360.

Fixed: the header overflowed at 1024 (workspace label and "Also join as…" now show text from 1280 and
1536, icon only below); nav links wrapped onto two lines at 1440; the switch, checkbox, filter-chip
remove button and the "Why?" link on messages were under 44px (the tap area is enlarged without
changing the layout); links on home, categories, support, dashboard and gig detail were under 44px.

Not verified: a real phone keyboard on the gig form and checkout (the page uses
`interactive-widget=resizes-content`, set in the artist pass).

## 4. Accessibility

| Before | After |
| --- | --- |
| Gig review step was a broken `dl` | List of sections with real `dl`, "Edit" has a hidden name |
| After a failed Next nothing took focus | First invalid field is focused, `aria-invalid` set, message linked |
| Onboarding: same, and "State:" line appeared late and shifted the Next button under the pointer (a lost click) | Same focus fix; state comes from the chosen city |
| Gig tabs pointed at a panel that did not exist | Panel wraps the list |
| Payment result was silent | `role="status"`, or `role="alert"` when it failed |
| Heading and step order on the gig form | Step heading takes focus on each step |
| Inline links in legal and accessibility text told apart by colour | Underlined |

Unique titles: a test checks all 81 screens except pages that share a title on purpose (sign-in
variants, payment states).

## 5. Performance

| Measure | Before | After |
| --- | --- | --- |
| Initial JS, gzip | 230.9 KB (pass start) | 237.5 KB / 241.6 KB |
| Compare panel, checkout, gig form | Gig form and checkout already lazy | Compare is now a separate chunk too |

The demo accounts were bundled into the entry (249.5 KB). They moved to `src/data/demoAccounts.ts`,
which saved 8 KB. The rest of the rise from 230.9 is the SEO work and the new states.

**Lighthouse 12, mobile, three runs each, local HTTP/2 + Brotli:**

| Page | Performance | Accessibility | Best practices | SEO | LCP |
| --- | --- | --- | --- | --- | --- |
| Category | 93, 96, 95 | 100 | 100 | 100 | 2.6–2.9 s |
| Artist profile | 93, 93, 94 | 100 | 100 | 100 | 2.9–3.0 s |

LCP is above 2.5 s for the same reason as the artist pass: the app and data load before the image
is requested. Prerendering (see `docs/SEO.md`) is the fix.

## 6. Copy

| Before | After |
| --- | --- |
| Booking said online payment "isn't available yet" and to "agree payment arrangements with the artist", while checkout existed | Says payment is switched off, the booking stays unpaid, and not to send money outside Cultgig |
| FAQ "Can I pay through Cultgig?" said "Not yet" regardless of settings | Follows the payments switch; both answers say the same thing as the banner (JSON-LD uses the same text) |
| Pricing: "No charge during preview", "Pre-launch pricing notice", "Commercial terms are being finalised", while the gig form and checkout already show 5% (min ₹49) and 10% | Pricing states the real fees from `FEES`, and says nothing is charged until payment opens |
| Meta description and FAQ page description said "launch pricing status" and "launch readiness" | Plain descriptions |
| Footer "Pricing & launch fees" | "Pricing and fees" |
| Bookings page titled "Bookings" for clients | "Your bookings" |
| "Load more" on gigs and reviews | "Load more gigs" / "Load more reviews" |

Dates read "12 Mar 2027, Fri" and money uses ₹ with Indian grouping everywhere I looked; I found no
raw ISO dates in rendered text. Copy was audited by search, then by reading the payments, pricing
and error strings. I did not read every string.

**Could not fix.** The legal pages still say they are draft placeholder text pending review by an
Indian lawyer (terms, privacy, refunds, client agreement, grievance contacts, the "Legal entity
pending confirmation" footer line). That is true, so I left it. Someone with authority needs to
replace it. **The fee percentages on the Pricing page come from code, not from a business decision I
could check.** Confirm 5% (minimum ₹49) and 10% before the page goes live. Receipts still say GST
treatment is to be confirmed.

## 7. Visual baselines

162 screenshots (81 screens at 360 and 1440). They were rendered on this Linux machine. I looked
at a sample, not all 162. Ten older baselines (booking detail, message thread, public profile, terms,
privacy) had drifted before this pass, from the footer links and role button changes; they were
re-rendered.

CI: new workflow `.github/workflows/browser-suite.yml` runs the whole browser suite on
ubuntu-latest for pull requests that touch `src`, `e2e` or config. If the screenshots fail there
(different fonts), run it by hand with `update_snapshots` ticked, check the images in the
`screenshot-baselines` artifact, and commit them. **It has not run yet**, so whether these baselines
match GitHub's machines is unknown.

## Not verified

- Lighthouse on Vercel; real checkout with Razorpay (test keys were rejected, payments were tested
  against the fake); Clerk's real widgets; a screen reader; a phone keyboard.
- Dialogs, sheets and error states beyond what the flow tests open.
- `npm run build` with the production `.env` failed twice here: the PostHog source-map upload timed
  out. The same build with the upload switched off passes. It is a network failure, but check it
  before the next deploy.

## Running the checks

```sh
npm run typecheck && npm run lint && npm test && npm run build
npx playwright test
```

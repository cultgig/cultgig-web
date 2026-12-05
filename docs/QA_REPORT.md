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

# Seed plan: the first 20–30 artists

## The rule

**Do not create fake artists, fake reviews or fake gigs on the live site.** Not to fill an empty
page, not for a screenshot, not "just for a day". No profiles for people who did not sign up, no
bookings made to earn a review, no test accounts left published.

For demos, use a **separate demo environment** that is clearly labelled as one: demo mode
(`VITE_APP_MODE=demo`), which keeps everything in the visitor's own browser and takes no money. Test
the real system on staging, never on the live site.

## Before you invite anyone

- The launch gates in [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md) are all GO.
- Be honest about what does not work yet. Today a client cannot post a gig on the live site, so do
  not promise artists a feed of gigs.

## Invite list

Aim to invite about 60 to get 20–30 live. Invite in groups of five, so you can fix problems between
groups.

- Pick **one city** and **3–4 categories**, so a client who arrives finds a real choice.
- Start with people you or your team know, then their recommendations.
- Choose people who already take paid bookings and have work to show.
- Everyone must be 18 or older.
- Message people one at a time, from a person. Do not scrape contacts or send bulk messages.

Keep the list in a private sheet that only the team can open, holding only what you need:

| Name | Category | City | Who knows them | Invited | Replied | Call date | Published | Problems |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |

**Invitation**

> Hi [name], I'm [your name] from Cultgig. We're starting with a small group of [category] artists in
> [city]. You list your work and prices, clients send enquiries, and payment is taken before the
> event. Cultgig keeps 10% of the agreed amount from you. We're new, so I can't promise bookings.
> Would you try a 10-minute setup call this week?

## What to ask them to have ready

- A clear photo of themselves.
- **3 portfolio items**: photos, short videos (up to 60 seconds), audio (up to 3 minutes), or links
  from YouTube, Vimeo, SoundCloud, Spotify or Instagram. Links must start `https://` and **leave out
  `www.`** for now.
- **1 service** with a price: what it is, what is included, how long it takes.
- A short tagline and a few lines about their work (at least 80 characters).
- A UPI ID or bank account, to add later under Settings → Payout. They type it in themselves.

They must own the work or have permission to share it.

## 10-minute onboarding call

The artist does the typing on their own phone or laptop. Never ask for a password, OTP, bank details
or ID documents.

| Minute | Say and do |
| --- | --- |
| 0–1 | "Thanks for your time. Cultgig is new. I'll help you set up your profile, and please tell me wherever it's confusing." Ask before recording anything |
| 1–2 | They sign up at the site with Google or email, and choose to join as an artist |
| 2–4 | Name, category, city, then the quick questions and a profile photo |
| 4–6 | Tagline, bio, languages, experience. Then their one service and price |
| 6–7 | Weekly availability and notice period |
| 7–9 | They read and accept the terms. Add three portfolio items and publish |
| 9–10 | Explain money: "The client pays before the event. You get the agreed amount minus 10%, sent after the event is completed. Share contact details only after payment." Ask: "What nearly made you stop?" |

If they ask something you do not know, say you will find out. Do not guess about tax, fees or when
money arrives.

Tattoo artists: they must confirm the hygiene and age statements, and staff review the profile at
`/admin/reports`.

## After the call

- Open their public profile and check it reads well. Suggest changes; do not edit it for them.
- Write down every point where they hesitated. Fix the common ones before the next group.
- Message them after 3 days if they have not published.
- Reply to their questions within a day.

## What to watch

- Invited → called → published. If people stop at the same step, fix that step first.
- Enquiries received, and how quickly artists reply (enquiries expire after 7 days).
- Reviews only appear after real, completed bookings. Never ask for one in exchange for anything.

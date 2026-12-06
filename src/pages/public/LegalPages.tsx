import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { siteConfig } from "@/config/site";
import { FEES } from "@/domain/fees";
import { CANCELLATION_REFUND_BANDS } from "@/domain/cancellation";
import { LEGAL_DRAFT_BANNER_VISIBLE } from "@/domain/legalVersions";
import { usePageMeta } from "@/hooks/usePageMeta";

import type { LegalKind } from "./legalKinds";

export type { LegalKind };

type LegalSection = {
  heading: string;
  body: string[];
  table?: { headers: string[]; rows: string[][] };
};

const retentionRows = [
  ["Account and profile", "While your account is active. After a valid deletion request, we remove or de-identify personal details except records we must retain."],
  ["Client onboarding and preferences", "Client name, city, organisation details, categories, budget preferences and event preferences are kept while the account is active, then removed or de-identified following a valid deletion request unless retention is required."],
  ["Client gigs, applications and inquiries", "Closed gigs and related application or inquiry records are retained only as needed for marketplace safety, disputes and legal/accounting obligations; non-required client-identifying details are removed or de-identified after deletion."],
  ["Reviews written by clients", "A review and its rating may be retained with the booking record for integrity and dispute handling. Client-identifying account details are removed or de-identified after deletion; another person's reply is not exported as the client's data."],
  ["Bookings, payments, refunds and payouts", "Kept as transaction/accounting records for the period required by applicable law; direct identifiers are removed or de-identified where feasible. Exact periods need legal confirmation."],
  ["Messages", "Kept while accounts are active. After account deletion, messages are deleted or de-identified within 90 days, subject to an active dispute or legal hold."],
  ["Media and portfolio", "Kept while linked to an active profile or portfolio item. Removed items and account-deletion media are queued for removal from Cloudinary."],
  ["Support, safety and disputes", "Kept while a case is open and for any applicable legal or limitation period; the exact schedule requires legal confirmation."],
  ["Analytics", "PostHog analytics are off unless you opt in. If you opt in, we record which steps you complete, page addresses and error reports against your account id, without your name, email, phone number or messages. Retention follows the configured project setting, which must be confirmed before launch."],
];

const legalDocs: Record<
  LegalKind,
  { title: string; summary: string; sections: LegalSection[] }
> = {
  terms: {
    title: "Terms & Conditions",
    summary: "Draft platform terms for Cultgig accounts, creative briefs, offers and bookings in India.",
    sections: [
      {
        heading: "1. Who may use Cultgig",
        body: [
          "Cultgig is intended only for people who are at least 18 years old and legally able to enter into agreements. By creating an account or using the marketplace, you confirm that you are 18 or older. People under 18 may not create accounts, book services or provide services through Cultgig.",
          "Tattoo services are restricted to adults and must be provided in a lawful, hygienic professional setting. These eligibility and safety terms are draft placeholders for review by Indian legal counsel.",
        ],
      },
      {
        heading: "2. Cultgig's role",
        body: [
          "Cultgig is a marketplace that provides technology for clients and independent artists to discover each other, exchange briefs and manage offers and bookings. Cultgig is not the performer, the client's agent or the artist's employer, and does not itself perform the booked creative service. The client and artist are responsible for agreeing the scope and carrying it out.",
        ],
      },
      {
        heading: "3. Offers, bookings and payments",
        body: [
          "The latest offer accepted by both parties records the agreed scope, price, date and other booking terms. Clients pay through the enabled checkout before a confirmed booking. Funds are held for the booking and, after completion is confirmed (or auto-completed under the product rules), a 24-hour hold applies before payout; a dispute freezes payout during staff review. Artists receive the agreed artist amount less the stated commission, and clients see the service fee before payment. Cancellation outcomes are described in the Refund Policy.",
        ],
      },
      {
        heading: "4. Responsible use and content",
        body: [
          "Users must provide accurate information, respect each other, own or have permission to share submitted content, and comply with law. Fraud, harassment, unsafe demands, impersonation, infringement and attempts to divert platform bookings or payments are prohibited.",
        ],
      },
      {
        heading: "5. Contact and legal review",
        body: [
          `Cultgig's operating entity and registered address are pending confirmation: ${siteConfig.legalEntityName}; ${siteConfig.registeredAddress}. These draft terms, applicable law, jurisdiction and liability language must be reviewed and finalized by an Indian lawyer before launch.`,
        ],
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    summary: "A plain-language draft of how Cultgig handles personal data, intended to be reviewed against India's DPDP Act, 2023.",
    sections: [
      {
        heading: "1. Information we collect",
        body: [
          "We collect your name and email address from Clerk when you sign in; profile details and preferences; portfolio items and media; messages and inquiries; booking, offer, cancellation, dispute and payment records; and account/support activity.",
          "For clients, we collect your name and email from Clerk; city; onboarding answers and preferences; gigs you post; applications, inquiries and messages associated with your activity; booking, offer and payment records; and an optional contact phone if you choose to add one. For artists, we also collect profile, portfolio, availability and payout setup information. Sensitive payout details are not shown in public profiles. We do not request access to your email inbox.",
        ],
      },
      {
        heading: "2. Why we use it",
        body: [
          "We use this information to create and secure accounts, show profiles and portfolios, match artists and briefs, communicate about inquiries and bookings, process payments/refunds/payouts, prevent abuse, provide customer support, meet accounting and legal obligations, and improve the service when analytics consent is given.",
        ],
      },
      {
        heading: "3. Service providers that process information",
        body: [
          "Clerk provides authentication; MongoDB Atlas stores marketplace records; Cloudinary stores and delivers media; Razorpay processes checkout and payment-related events; Resend sends selected transactional email; PostHog provides analytics only after you opt in; and Vercel hosts and delivers the application. These providers process information under their own service terms and privacy documentation. Data locations, transfer terms and processor contracts need legal confirmation before launch.",
        ],
      },
      {
        heading: "4. How long information is kept",
        body: [
          "This draft schedule describes the intended approach. A lawyer must confirm statutory retention periods, exceptions and any required notice before launch.",
        ],
        table: { headers: ["Information", "Draft retention"], rows: retentionRows },
      },
      {
        heading: "5. Access, correction, export and deletion",
        body: [
          "You can review and correct account/profile details in Settings and the relevant profile screens. Use Settings → Privacy → Download my data to request an export of information associated with your account. Use Settings → Privacy → Delete account to request account deletion.",
          "Deletion may be delayed while an active booking, dispute or unpaid payout is resolved. Booking and payment records may be retained in de-identified form where required for accounting or legal purposes. Linked media is queued for removal from Cloudinary. Messages are intended to be deleted or de-identified within 90 days after account deletion, subject to a dispute or legal hold.",
          `For a privacy question or grievance, contact ${siteConfig.grievanceOfficerName} at ${siteConfig.grievanceOfficerEmail || "grievance email pending publication"} or ${siteConfig.supportEmail || "support email pending publication"}. The grievance contact and process must be confirmed before launch.`,
        ],
      },
      {
        heading: "6. India's data-protection framework",
        body: [
          "This policy is a draft aimed at India's Digital Personal Data Protection Act, 2023. It is not legal advice and does not claim that every statutory requirement has been satisfied. Counsel must confirm lawful basis/consent language, notices, rights, grievance timelines, retention, processor arrangements and cross-border transfers.",
        ],
      },
    ],
  },
  refunds: {
    title: "Refund & Cancellation Policy",
    summary: "Draft cancellation and refund outcomes for Cultgig bookings; all terms require legal review before launch.",
    sections: [
      {
        heading: "1. Cancellation outcomes",
        body: [
          "The following table reflects the current product rules and is draft placeholder copy. The final treatment of platform fees, late-cancellation balances, gateway charges and exceptional circumstances must be confirmed by counsel and clearly disclosed before a booking is accepted.",
        ],
        table: {
          headers: ["Who cancels and when", "Agreed amount refunded", "Service fee refunded", "Artist payout / account action"],
          rows: [
            ...CANCELLATION_REFUND_BANDS.map((band) => [`Client, ${band.when}`, band.agreedAmount, band.serviceFee, "No payout"]),
            ["Artist, any time", "Full agreed amount", "Full service fee", "No payout; 1 strike"],
          ],
        },
      },
      {
        heading: "2. Disputes and payment timing",
        body: [
          "Raise a dispute from the booking page and provide relevant details. A dispute may pause payout or status changes while Cultgig reviews the booking record. Refunds are sent to the original payment method when supported by the payment provider; the provider's processing time may vary.",
          "The current implementation leaves the handling of money retained after a late client cancellation unresolved. This must be decided, documented and reviewed before launch.",
        ],
      },
    ],
  },
  cancellation: {
    title: "Cancellation Policy",
    summary: "Operational cancellation, rescheduling and evidence guidance for Cultgig bookings.",
    sections: [
      { heading: "1. Cancellation notice", body: ["Submit cancellation or rescheduling requests in the booking thread so the booking record contains the request and its time. Any applicable refund is governed by the Refund Policy and the accepted offer."] },
      { heading: "2. Payment-provider limits", body: ["Where checkout is enabled, approved refunds are returned to the original payment instrument and remain subject to provider processing times."] },
    ],
  },
  "community-guidelines": {
    title: "Community Guidelines",
    summary: "Draft standards for respectful, safe and honest participation on Cultgig.",
    sections: [
      { heading: "1. Respect and safety", body: ["Treat clients, artists and staff professionally. Harassment, discrimination, threats, unsafe venue demands, deceptive pricing and retaliation are not allowed. Everyone using Cultgig must be at least 18."] },
      { heading: "2. Genuine work and honest profiles", body: ["Show work you created or have permission to display. Do not impersonate another person, misrepresent experience, upload stolen or infringing work, or use deceptive reviews."] },
      { heading: "3. Keep bookings on Cultgig", body: ["Do not pressure another user to move a Cultgig inquiry, booking or payment off-platform to avoid fees or safeguards. Report suspected diversion or fraud through support."] },
      { heading: "4. Consequences", body: ["Cultgig may remove content, restrict features, pause a profile or suspend an account while reviewing reports. Any moderation and appeal process must be confirmed by legal counsel before launch."] },
    ],
  },
  "artist-agreement": {
    title: "Artist Agreement",
    summary: "Draft terms for independent artists offering creative services through Cultgig.",
    sections: [
      { heading: "1. Independent artist", body: ["You provide services as an independent professional and are responsible for your agreed deliverables, licenses, taxes, registrations and legal compliance. Cultgig does not employ you or supervise how you perform your craft."] },
      { heading: "2. Commission and payout", body: [`Cultgig's current product setting deducts an artist commission of ${Math.round(FEES.artistCommissionRate * 100)}% from the agreed booking price. Any separate client service fee is charged to the client and is not an artist deduction. Payout is held until the booking is completed and the current 24-hour payout hold passes; a dispute or report can pause release. Payout timing also depends on the configured payout method and provider. These terms and tax treatment require legal and accounting review.`] },
      { heading: "3. Cancellations and strikes", body: ["Artist cancellation currently results in a refund of everything the client paid, no artist payout and one strike. Three artist strikes within 90 days pause the profile and require staff review before it can be published again. Client cancellations follow the Refund & Cancellation Policy. The final late-cancellation treatment is still pending legal review."] },
      { heading: "4. No off-platform dealing", body: ["Do not divert a Cultgig inquiry or booking, ask a client to pay outside Cultgig, or exchange contact/payment details to avoid platform fees or safeguards."] },
      { heading: "5. Safety and tattoo hygiene", body: ["Follow applicable safety, licensing and hygiene requirements. Tattoo services may be offered only to adults and must use lawful, hygienic professional practices. You are responsible for confirming client eligibility and obtaining any required consent before service."] },
      { heading: "6. Content ownership and display licence", body: ["You retain ownership of content you upload and must have the rights and permissions needed to share it. You grant Cultgig a limited, non-exclusive licence to host, display, resize and deliver your portfolio content to operate and promote your profile on Cultgig. You can remove portfolio items; the licence ends for removed content when deletion from active delivery is complete, subject to backups or legal retention."] },
      { heading: "7. Conduct and service delivery", body: ["Keep your profile, prices, availability and portfolio accurate. Deliver the scope in the accepted offer, communicate promptly, respect the venue and client, and use the booking thread for material changes, cancellations and disputes."] },
    ],
  },
  "client-agreement": {
    title: "Client Agreement",
    summary: "Draft terms for clients and hosts using Cultgig to find and book independent artists.",
    sections: [
      { heading: "1. The marketplace and your responsibilities", body: ["Cultgig is a marketplace and is not the performer. Artists are independent professionals; you choose who to contact and book. You and the artist agree the scope, schedule, venue requirements and deliverables in the offer. You must be at least 18 and provide accurate event details and safe working conditions."] },
      { heading: "2. What the service fee pays for", body: [`Cultgig adds a client service fee of ${Math.round(FEES.clientFeeRate * 100)}% of the agreed artist amount, subject to a minimum of ${Math.round(FEES.clientFeeMinPaise / 100)} rupees. It supports marketplace features such as discovery, messaging, booking administration, payment processing coordination and support. It is not an artist charge or a guarantee of the artist's work. The exact amount is shown before checkout.`] },
      { heading: "3. Payment timing and payout hold", body: ["You pay through the enabled checkout after accepting an offer, within the booking's 48-hour payment window. Payment is held in an escrow-style arrangement for the booking rather than paid directly to the artist at checkout; this describes the product flow and does not represent that Cultgig is a regulated escrow provider. Following completion confirmation, payout is subject to a 24-hour hold; if you do not confirm, the booking auto-completes 72 hours after the event under the current product rules. A dispute freezes payout while staff review it. Provider and bank processing times can add delay. The legal structure of this holding arrangement must be confirmed by counsel before launch."] },
      { heading: "4. Cancellation and refunds", body: ["The current product refund bands are shown below and remain draft placeholders pending legal review. The service fee is not returned for a client cancellation; if the artist cancels, the current product rule refunds the full amount paid, including the service fee."] },
      { heading: "5. Disputes and review timelines", body: ["Report a problem from the booking page and include relevant details or evidence. Opening a dispute freezes the artist's payout while staff review the booking, offer, messages and evidence. Staff will communicate updates and an outcome through the platform. The current product does not set a fixed dispute-resolution deadline; a response and resolution target is a placeholder for legal and operational review before launch."] },
      { heading: "6. Contact details and conduct", body: ["Phone numbers and email addresses remain hidden in Cultgig messages until the booking is confirmed. This protects the platform payment and booking record. Do not pressure another user to move an inquiry, booking or payment off-platform. Treat artists respectfully, provide a safe venue, and do not request unlawful, deceptive or unsafe work."] },
      { heading: "7. Cancellation table", body: [], table: {
        headers: ["Client cancellation timing", "Agreed amount refunded", "Service fee refunded"],
        rows: [
          ...CANCELLATION_REFUND_BANDS.map((band) => [band.when, band.agreedAmount, band.serviceFee]),
          ["Artist cancels at any time", "Full agreed amount", "Full service fee"],
        ],
      } },
      { heading: "8. Draft status", body: ["This Client Agreement is placeholder text, not legal advice, and must be reviewed and approved by an Indian lawyer before launch. The pending legal review banner applies to this page and every linked policy."] },
    ],
  },
  grievance: {
    title: "Grievance Redressal",
    summary: "Draft contact details and process for raising a grievance with Cultgig.",
    sections: [
      { heading: "1. Grievance officer", body: [`Name: ${siteConfig.grievanceOfficerName}. Email: ${siteConfig.grievanceOfficerEmail || "grievance email pending publication"}. Support email: ${siteConfig.supportEmail || "support email pending publication"}. The grievance officer's name and contact details are placeholders until verified before launch.`] },
      { heading: "2. How to raise a grievance", body: ["Email the grievance contact with your account email, booking or conversation reference, a description of the issue and relevant evidence. Do not email payment credentials or unnecessary sensitive information. The response and escalation timelines must be reviewed against applicable law."] },
    ],
  },
  contact: {
    title: "Contact Cultgig",
    summary: "Support and grievance contacts. Placeholder details must be confirmed before launch.",
    sections: [
      { heading: "1. Customer support", body: [`Email: ${siteConfig.supportEmail || "support email pending publication"}${siteConfig.supportPhone ? ` · Phone: ${siteConfig.supportPhone}` : ""}. Include your account email and relevant booking or conversation reference. Do not send passwords, full card numbers or bank credentials.`] },
      { heading: "2. Grievance officer", body: [`Name: ${siteConfig.grievanceOfficerName}. Email: ${siteConfig.grievanceOfficerEmail || "grievance email pending publication"}. These are required launch placeholders and must be verified by Cultgig and reviewed by counsel.`] },
    ],
  },
  eligibility: {
    title: "18+ Eligibility",
    summary: "Cultgig is an adults-only marketplace.",
    sections: [
      { heading: "Adults only", body: ["You must be at least 18 years old to create an account, browse or contact artists through an account, post a gig, book a service or offer services on Cultgig. By continuing, you confirm that you are 18 or older. Users under 18 may not use Cultgig. Tattoo services are limited to adults and must follow applicable laws and hygiene requirements. This statement is a draft pending legal review."] },
    ],
  },
  cookies: {
    title: "Cookie & Local Storage Policy",
    summary: "What Cultgig stores in your browser and why.",
    sections: [
      { heading: "1. Essential storage", body: ["Cultgig uses essential browser storage to keep the service working and, in demo mode, hold illustrative marketplace data locally."] },
      { heading: "2. Optional analytics", body: ["PostHog analytics are off unless you explicitly opt in using the analytics banner. You can change your choice by clearing the local analytics preference; analytics may then be offered again."] },
    ],
  },
  "payments-and-fees": {
    title: "Payments & Fees",
    summary: "How Cultgig payments and fees are intended to work.",
    sections: [
      { heading: "1. Current status", body: ["Payment availability depends on the environment and provider configuration. Do not treat this draft as confirmation that live checkout or payouts are available."] },
      { heading: "2. Fees", body: [`Any client service fee and artist commission must be shown before offer acceptance. The current artist commission setting is ${Math.round(FEES.artistCommissionRate * 100)}%; this is draft information and may change only for future bookings after clear notice.`] },
    ],
  },
  disputes: {
    title: "Dispute Resolution",
    summary: "Draft process for addressing a problem with a booking.",
    sections: [
      { heading: "1. Raise a dispute", body: ["Use the booking page to describe the issue and provide relevant evidence. An open dispute may pause payout or further status changes."] },
      { heading: "2. Review and outcome", body: ["Cultgig may review the accepted offer, booking messages and submitted evidence. Any refund or other outcome is subject to the Refund & Cancellation Policy and applicable law; the final procedure requires legal review."] },
    ],
  },
};

export function LegalDocumentPage({ kind }: { kind: LegalKind }) {
  const doc = legalDocs[kind];
  usePageMeta(doc.title, doc.summary);

  return (
    <main id="main-content" className="page-container py-12 lg:py-16">
      <div className="mx-auto max-w-3xl space-y-10">
        {LEGAL_DRAFT_BANNER_VISIBLE && (
          <NoticeBanner tone="warning" title="Draft — pending legal review">
            This page contains placeholder policy copy and is not legal advice. An Indian lawyer must
            review and approve it before launch.
          </NoticeBanner>
        )}
        <header className="space-y-4 border-b border-line pb-8">
          <h1 className="type-title text-ink-strong">{doc.title}</h1>
          <p className="type-body-lg text-ink-secondary">{doc.summary}</p>
          <p className="type-caption text-ink-secondary">Cultgig Legal · Draft updated 6 December 2026</p>
        </header>
        <div className="space-y-8">
          {doc.sections.map((section) => (
            <section key={section.heading} className="space-y-3">
              <h2 className="type-h2 text-ink-strong">{section.heading}</h2>
              {section.body.map((paragraph) => (
                <p key={paragraph} className="max-w-[72ch] text-emphasis leading-7 text-ink">{paragraph}</p>
              ))}
              {section.table && (
                <div className="overflow-x-auto rounded-xl border border-line" role="region" aria-label={`${section.heading} table`} tabIndex={0}>
                  <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                    <thead className="bg-surface-low">
                      <tr>{section.table.headers.map((header) => <th key={header} scope="col" className="border-b border-line px-4 py-3 font-semibold text-ink">{header}</th>)}</tr>
                    </thead>
                    <tbody>
                      {section.table.rows.map((row) => (
                        <tr key={row[0]} className="align-top even:bg-surface-low/50">
                          {row.map((cell, index) => <td key={`${row[0]}-${index}`} className="border-b border-line px-4 py-3 leading-6 text-ink-secondary last:border-0">{cell}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}

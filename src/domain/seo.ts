import { categoryLabel } from "@/data/categories";
import type { FAQItemData } from "@/content/faq";
import type { PublicArtistProfileDto } from "@/domain/publicProfile";
import { ogImageUrl } from "@/domain/mediaUrl";

/** Structured data is plain JSON. */
export type JsonLd = Record<string, unknown>;

export function absoluteUrl(siteUrl: string, path: string): string {
  const base = siteUrl.replace(/\/+$/, "");
  if (!path || path === "/") return `${base}/`;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`.replace(/(?<=.)\/+$/, "");
}

/** The same address however it was typed: no trailing slash, no query, no fragment. */
export function canonicalPath(pathname: string): string {
  const clean = pathname.split(/[?#]/)[0] || "/";
  return clean.length > 1 ? clean.replace(/\/+$/, "") || "/" : "/";
}

function httpsOnly(values: (string | undefined)[]): string[] {
  return values.filter((value): value is string => Boolean(value && /^https:\/\//.test(value)));
}

export interface OrganizationInput {
  siteUrl: string;
  name: string;
  description: string;
  /** Only profiles that really exist: unset ones arrive as empty strings and are dropped. */
  sameAs: (string | undefined)[];
  supportEmail?: string;
}

/**
 * Organization for the home page. It carries no logo, because the only raster we have is the
 * 1200x630 share image, which is not a logo and would fail Google's logo guidance. Add `logo`
 * when there is a square mark of at least 112px.
 */
export function organizationJsonLd(input: OrganizationInput): JsonLd {
  const sameAs = httpsOnly(input.sameAs);
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: input.name,
    url: absoluteUrl(input.siteUrl, "/"),
    description: input.description,
    ...(sameAs.length ? { sameAs } : {}),
    ...(input.supportEmail ? { contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: input.supportEmail } } : {}),
  };
}

export interface Crumb { name: string; path: string }

export function breadcrumbJsonLd(siteUrl: string, crumbs: Crumb[]): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absoluteUrl(siteUrl, crumb.path),
    })),
  };
}

/** The questions and answers exactly as the page shows them. */
export function faqJsonLd(items: readonly Pick<FAQItemData, "question" | "answer">[]): JsonLd | null {
  if (items.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

/** True only for a rating we can stand behind: at least one review and an average on the 1 to 5 scale. */
export function hasRealRating(profile: Pick<PublicArtistProfileDto, "ratingAvg" | "ratingCount">): boolean {
  return Number.isInteger(profile.ratingCount) && profile.ratingCount > 0
    && Number.isFinite(profile.ratingAvg) && profile.ratingAvg >= 1 && profile.ratingAvg <= 5;
}

/** The 1200x630 share image for a cover, or undefined when the cover is not one of ours. */
export function artistShareImage(coverPublicId: string, cloudName: string): string | undefined {
  if (!coverPublicId || /^https?:\/\//.test(coverPublicId)) return undefined;
  try {
    return ogImageUrl(coverPublicId, cloudName);
  } catch {
    return undefined;
  }
}

export function artistPageTitle(profile: Pick<PublicArtistProfileDto, "displayName" | "primaryCategory" | "city">): string {
  return `${profile.displayName}, ${categoryLabel(profile.primaryCategory)} in ${profile.city}`;
}

export function artistMetaDescription(profile: Pick<PublicArtistProfileDto, "displayName" | "primaryCategory" | "city" | "tagline">): string {
  const lead = `${profile.displayName} is a ${categoryLabel(profile.primaryCategory).toLowerCase()} artist in ${profile.city}.`;
  const tagline = profile.tagline.trim();
  return truncate(tagline ? `${lead} ${tagline}` : `${lead} See the portfolio, services and reviews, then request a quote on Cultgig.`, 160);
}

export function truncate(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export interface ArtistJsonLdInput {
  siteUrl: string;
  profile: PublicArtistProfileDto;
  image?: string;
}

/**
 * Structured data for one artist, built only from the public profile.
 *
 * schema.org gives `aggregateRating` to Organization, Place and Product-like types, not to
 * Person. So a profile with reviews is described as a LocalBusiness (the one type that may
 * carry the rating), and a solo artist with none is a Person. A rating is emitted only when
 * there is at least one review, and never as a made-up number. Individual reviews, contact
 * details, prices and user ids are left out on purpose.
 */
export function artistJsonLd({ siteUrl, profile, image }: ArtistJsonLdInput): JsonLd {
  const rated = hasRealRating(profile);
  const url = absoluteUrl(siteUrl, `/artists/${profile.slug}`);
  const address = {
    "@type": "PostalAddress",
    addressLocality: profile.city,
    ...(profile.state ? { addressRegion: profile.state } : {}),
    addressCountry: "IN",
  };
  const common = {
    "@context": "https://schema.org",
    name: profile.displayName,
    url,
    ...(image ? { image } : {}),
    ...(profile.tagline.trim() ? { description: truncate(profile.tagline, 300) } : {}),
    address,
  };
  if (!rated) {
    return { ...common, "@type": "Person", jobTitle: categoryLabel(profile.primaryCategory) };
  }
  return {
    ...common,
    "@type": "LocalBusiness",
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: Math.round(profile.ratingAvg * 10) / 10,
      ratingCount: profile.ratingCount,
      bestRating: 5,
      worstRating: 1,
    },
  };
}

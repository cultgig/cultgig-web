import { useEffect } from "react";
import { appConfig } from "@/config/env";
import { pageDescriptions } from "@/config/site";
import { absoluteUrl, canonicalPath, type JsonLd } from "@/domain/seo";

const defaultDescription =
  "Cultgig is building a trusted space where artists and businesses can discover each other and build meaningful professional connections.";

export interface PageMeta {
  title: string;
  description: string;
  /** Path for the canonical URL and og:url. Defaults to the current path, without query or hash. */
  path?: string;
  /** Absolute address of the share image. Defaults to the site-wide image. */
  image?: string;
  type?: "website" | "profile" | "article";
  /** Structured data for this page. Pass nothing, and no JSON-LD is written. */
  jsonLd?: JsonLd | JsonLd[] | null;
  /** Keep this page out of search results. */
  noindex?: boolean;
}

export type PageMetaOptions = Partial<Omit<PageMeta, "title" | "description">>;

const SCHEMA_ATTR = "data-cultgig-schema";

function setMeta(doc: Document, key: string, content: string, property = false) {
  const attr = property ? "property" : "name";
  let el = doc.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = doc.createElement("meta");
    el.setAttribute(attr, key);
    doc.head.append(el);
  }
  el.content = content;
}

/**
 * Writes the title, description, canonical address, Open Graph and Twitter tags, and the page's
 * JSON-LD, into the document head. Returns a function that removes what belongs to this page
 * alone (the structured data and any noindex), so one route's schema never lingers on the next.
 */
export function applyPageMeta(doc: Document, meta: PageMeta, pathname: string, siteUrl = appConfig.siteUrl): () => void {
  const fullTitle = `${meta.title} | Cultgig`;
  const canonical = absoluteUrl(siteUrl, canonicalPath(meta.path ?? pathname));
  const image = meta.image ?? `${siteUrl.replace(/\/+$/, "")}/og-image.jpg`;

  doc.title = fullTitle;
  setMeta(doc, "description", meta.description);
  setMeta(doc, "og:site_name", "Cultgig", true);
  setMeta(doc, "og:title", fullTitle, true);
  setMeta(doc, "og:description", meta.description, true);
  setMeta(doc, "og:type", meta.type ?? "website", true);
  setMeta(doc, "og:url", canonical, true);
  setMeta(doc, "og:image", image, true);
  setMeta(doc, "twitter:card", "summary_large_image");
  setMeta(doc, "twitter:title", fullTitle);
  setMeta(doc, "twitter:description", meta.description);
  setMeta(doc, "twitter:image", image);

  let link = doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = doc.createElement("link");
    link.rel = "canonical";
    doc.head.append(link);
  }
  link.href = canonical;

  doc.head.querySelectorAll(`script[${SCHEMA_ATTR}]`).forEach((node) => node.remove());
  const blocks = meta.jsonLd ? (Array.isArray(meta.jsonLd) ? meta.jsonLd : [meta.jsonLd]) : [];
  for (const block of blocks) {
    const script = doc.createElement("script");
    script.type = "application/ld+json";
    script.setAttribute(SCHEMA_ATTR, "true");
    // "<" is escaped so no text in the data can close the script element.
    script.textContent = JSON.stringify(block).replace(/</g, "\\u003c");
    doc.head.append(script);
  }

  doc.head.querySelectorAll('meta[name="robots"]').forEach((node) => node.remove());
  if (meta.noindex) setMeta(doc, "robots", "noindex,follow");

  return () => {
    doc.head.querySelectorAll(`script[${SCHEMA_ATTR}]`).forEach((node) => node.remove());
    doc.head.querySelectorAll('meta[name="robots"]').forEach((node) => node.remove());
  };
}

export function usePageMeta(
  title: string,
  description: string | undefined = pageDescriptions[title] ?? defaultDescription,
  options: PageMetaOptions = {},
) {
  // Objects are new on every render; the serialised form says whether anything really changed.
  const jsonLdKey = options.jsonLd ? JSON.stringify(options.jsonLd) : "";
  const { path, image, type, noindex } = options;
  useEffect(() => {
    const jsonLd = jsonLdKey ? (JSON.parse(jsonLdKey) as JsonLd | JsonLd[]) : null;
    return applyPageMeta(document, { title, description: description.trim() || defaultDescription, path, image, type, noindex, jsonLd }, window.location.pathname);
  }, [title, description, path, image, type, noindex, jsonLdKey]);
}

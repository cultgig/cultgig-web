import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { applyPageMeta, usePageMeta, type PageMetaOptions } from "./usePageMeta";

const SITE = "https://www.cultgig.com";
const meta = (key: string, property = false) => document.head.querySelector<HTMLMetaElement>(`meta[${property ? "property" : "name"}="${key}"]`)?.content;
const canonical = () => document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
const schemas = () => Array.from(document.head.querySelectorAll('script[type="application/ld+json"][data-cultgig-schema]')).map((node) => JSON.parse(node.textContent ?? ""));

function Page({ title, description, options }: { title: string; description?: string; options?: PageMetaOptions }) {
  usePageMeta(title, description, options);
  return null;
}

afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
  document.title = "";
});

describe("usePageMeta", () => {
  it("sets the title, description, canonical address and Open Graph tags for a route", () => {
    window.history.pushState(null, "", "/categories/mehendi-artists?page=2#top");
    render(<Page title="Mehendi artists in India" description="Hire mehendi artists." />);
    expect(document.title).toBe("Mehendi artists in India | Cultgig");
    expect(meta("description")).toBe("Hire mehendi artists.");
    // The canonical drops the query and hash and uses the configured site address, not the host the page is on.
    expect(canonical()).toBe(`${SITE}/categories/mehendi-artists`);
    expect(meta("og:url", true)).toBe(`${SITE}/categories/mehendi-artists`);
    expect(meta("og:title", true)).toBe("Mehendi artists in India | Cultgig");
    expect(meta("og:description", true)).toBe("Hire mehendi artists.");
    expect(meta("og:type", true)).toBe("website");
    expect(meta("og:image", true)).toBe(`${SITE}/og-image.jpg`);
    expect(meta("twitter:card")).toBe("summary_large_image");
    expect(meta("twitter:title")).toBe("Mehendi artists in India | Cultgig");
    expect(meta("twitter:image")).toBe(`${SITE}/og-image.jpg`);
  });

  it("uses the image, path and type a route supplies", () => {
    window.history.pushState(null, "", "/somewhere");
    render(<Page title="Asha" description="d" options={{ path: "/artists/asha", type: "profile", image: "https://res.cloudinary.com/demo/image/upload/c_fill,w_1200,h_630/cover" }} />);
    expect(canonical()).toBe(`${SITE}/artists/asha`);
    expect(meta("og:type", true)).toBe("profile");
    expect(meta("og:image", true)).toContain("w_1200,h_630");
    expect(meta("twitter:image")).toContain("w_1200,h_630");
  });

  it("falls back to a default description when none is given", () => {
    render(<Page title="Anything" description="" />);
    expect(meta("description")).toMatch(/Cultgig/);
  });

  it("writes no structured data unless the page supplies some", () => {
    render(<Page title="Plain page" description="d" />);
    expect(schemas()).toEqual([]);
  });

  it("writes the structured data a page supplies, and removes it when the page goes", () => {
    const view = render(<Page title="FAQ" description="d" options={{ jsonLd: { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] } }} />);
    expect(schemas()).toHaveLength(1);
    expect(schemas()[0]["@type"]).toBe("FAQPage");
    view.unmount();
    expect(schemas()).toEqual([]);
  });

  it("replaces one route's structured data with the next route's", () => {
    const view = render(<Page title="A" description="d" options={{ jsonLd: { "@type": "Organization" } }} />);
    view.rerender(<Page title="B" description="d" options={{ jsonLd: [{ "@type": "BreadcrumbList" }] }} />);
    expect(schemas().map((block) => block["@type"])).toEqual(["BreadcrumbList"]);
  });

  it("cannot be broken out of by text inside the data", () => {
    render(<Page title="X" description="d" options={{ jsonLd: { name: "</script><script>alert(1)</script>" } }} />);
    const node = document.head.querySelector('script[data-cultgig-schema]')!;
    expect(node.textContent).not.toContain("</script>");
    expect(JSON.parse(node.textContent!).name).toBe("</script><script>alert(1)</script>");
    expect(document.head.querySelectorAll("script").length).toBe(1);
  });

  it("marks a page noindex only while it asks for it", () => {
    const view = render(<Page title="Thin" description="d" options={{ noindex: true }} />);
    expect(meta("robots")).toBe("noindex,follow");
    view.rerender(<Page title="Thin" description="d" options={{ noindex: false }} />);
    expect(meta("robots")).toBeUndefined();
  });
});

describe("applyPageMeta", () => {
  it("builds absolute addresses from the site address it is given", () => {
    applyPageMeta(document, { title: "T", description: "d" }, "/faq/", "https://staging.example.test/");
    expect(canonical()).toBe("https://staging.example.test/faq");
    expect(meta("og:image", true)).toBe("https://staging.example.test/og-image.jpg");
  });

  it("keeps the home page canonical as the bare site address", () => {
    applyPageMeta(document, { title: "T", description: "d" }, "/", SITE);
    expect(canonical()).toBe(`${SITE}/`);
  });
});

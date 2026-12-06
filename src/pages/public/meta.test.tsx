import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { detailedFaqList } from "@/content/faq";
import type { PublicArtistProfileDto } from "@/domain/publicProfile";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

vi.mock("@/config/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/config/env")>();
  return { ...original, appConfig: { ...original.appConfig, cloudinaryCloudName: "democloud", siteUrl: "https://www.cultgig.com" } };
});

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

const baseProfile: PublicArtistProfileDto = {
  id: "a1", slug: "asha-rao", displayName: "Asha Rao", tagline: "Bridal mehendi with fine detail", bio: "About Asha.",
  primaryCategory: "mehendi-artists", city: "Jaipur", state: "Rajasthan", coverPublicId: "artists/asha/cover", avatarPublicId: "",
  ratingAvg: 0, ratingCount: 0, responseLabel: "Replies within a day", completedBookings: 0, languages: ["Hindi"],
  travel: { mode: "both", radiusKm: 50, cities: [] }, services: [], portfolio: { items: [], nextCursor: null }, reviews: { items: [], nextCursor: null }, availability: {},
};

async function open(path: string, profile?: PublicArtistProfileDto) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  vi.spyOn(backend.market, "searchArtists").mockResolvedValue({ items: [], nextCursor: null, totalIsApproximate: true, approximateCount: 0 });
  if (profile) vi.spyOn(backend.market, "getPublicArtistProfile").mockResolvedValue(profile as never);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider><Routes /></TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
}

const meta = (key: string, property = false) => document.head.querySelector<HTMLMetaElement>(`meta[${property ? "property" : "name"}="${key}"]`)?.content;
const schemas = () => Array.from(document.head.querySelectorAll("script[data-cultgig-schema]")).map((node) => JSON.parse(node.textContent ?? ""));

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
  vi.restoreAllMocks();
});

describe("route metadata", () => {
  it("home: Organization structured data and the site description", async () => {
    await open("/");
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(schemas()).toHaveLength(1));
    expect(schemas()[0]).toMatchObject({ "@type": "Organization", name: "Cultgig", url: "https://www.cultgig.com/" });
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://www.cultgig.com/");
    expect(meta("og:title", true)).toBe("Find the talent behind unforgettable moments | Cultgig");
  });

  it("faq: FAQPage structured data matches the questions on the page, and no Organization", async () => {
    await open("/faq");
    await screen.findByText(detailedFaqList[0].question);
    await waitFor(() => expect(schemas()).toHaveLength(1));
    expect(schemas()[0]["@type"]).toBe("FAQPage");
    expect(schemas()[0].mainEntity).toHaveLength(detailedFaqList.length);
    for (const item of detailedFaqList) expect(screen.getByText(item.question)).toBeInTheDocument();
  });

  it("pages with nothing to declare write no structured data", async () => {
    await open("/pricing");
    await screen.findByRole("heading", { level: 1 });
    expect(document.title).toMatch(/Pricing/);
    expect(schemas()).toEqual([]);
  });

  it("artist without reviews: name, city and category in the title, a 1200x630 image, a Person and no rating", async () => {
    await open("/artists/asha-rao", baseProfile);
    await screen.findByRole("heading", { level: 1, name: "Asha Rao" });
    await waitFor(() => expect(document.title).toBe("Asha Rao, Mehendi artists in Jaipur | Cultgig"));
    expect(meta("og:image", true)).toBe("https://res.cloudinary.com/democloud/image/upload/c_fill,g_auto,f_jpg,q_auto,w_1200,h_630/artists/asha/cover");
    expect(meta("twitter:image")).toBe(meta("og:image", true));
    expect(meta("og:type", true)).toBe("profile");
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://www.cultgig.com/artists/asha-rao");
    expect(meta("description")).toContain("Asha Rao is a mehendi artists artist in Jaipur.");
    expect(schemas().map((block) => block["@type"])).toEqual(["Person"]);
    expect(JSON.stringify(schemas())).not.toMatch(/aggregateRating|ratingValue/);
  });

  it("artist with reviews: an AggregateRating built from the real numbers", async () => {
    await open("/artists/asha-rao", { ...baseProfile, ratingAvg: 4.5, ratingCount: 8 });
    await waitFor(() => expect(schemas()).toHaveLength(1));
    expect(schemas()[0]).toMatchObject({
      "@type": "LocalBusiness",
      name: "Asha Rao",
      aggregateRating: { "@type": "AggregateRating", ratingValue: 4.5, ratingCount: 8, bestRating: 5, worstRating: 1 },
    });
  });

  it("artist who is not found: noindex and no structured data", async () => {
    window.history.pushState(null, "", "/artists/nobody");
    const backend = createDemoBackend({ store: createMemoryStore() });
    const { DomainError } = await import("@/domain/errors");
    vi.spyOn(backend.market, "getPublicArtistProfile").mockRejectedValue(new DomainError("not_found", "gone"));
    render(
      <RouterProvider>
        <MarketplaceProvider backend={backend}>
          <QueryClientProvider client={createQueryClient()}><TooltipProvider><Routes /></TooltipProvider></QueryClientProvider>
        </MarketplaceProvider>
      </RouterProvider>,
    );
    await screen.findByText("This artist profile isn't available");
    await waitFor(() => expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow"));
    expect(schemas()).toEqual([]);
  });
});

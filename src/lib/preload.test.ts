import { afterEach, describe, expect, it } from "vitest";
import { heroImageLoading } from "./viewport";
import { preloadImage } from "./preload";

afterEach(() => { document.head.innerHTML = ""; });

describe("preloadImage", () => {
  it("adds one high-priority image preload, once, with its media condition", () => {
    preloadImage("/assets/hero.jpg", { media: "(min-width: 1024px)", fetchPriority: "high" });
    preloadImage("/assets/hero.jpg", { media: "(min-width: 1024px)", fetchPriority: "high" });
    const links = document.head.querySelectorAll('link[rel="preload"][as="image"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/assets/hero.jpg");
    expect(links[0].getAttribute("fetchpriority")).toBe("high");
    expect(links[0].getAttribute("media")).toBe("(min-width: 1024px)");
  });

  it("ignores an empty address", () => {
    preloadImage("");
    expect(document.head.querySelector("link")).toBeNull();
  });
});

describe("heroImageLoading", () => {
  it("is eager and high priority only where the hero is visible", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: true, media: query }) as MediaQueryList) as typeof window.matchMedia;
    expect(heroImageLoading()).toEqual({ loading: "eager", fetchpriority: "high" });
    window.matchMedia = ((query: string) => ({ matches: false, media: query }) as MediaQueryList) as typeof window.matchMedia;
    expect(heroImageLoading()).toEqual({ loading: "lazy" });
    window.matchMedia = original;
  });
});

import { describe, expect, it } from "vitest";
import { parsePortfolioLink } from "./portfolioLinks";

describe("parsePortfolioLink", () => {
  it.each([
    "https://youtube.com/watch?v=abcdefghijk",
    "https://youtu.be/abcdefghijk",
    "https://vimeo.com/123456",
    "https://soundcloud.com/artist/track",
    "https://open.spotify.com/track/123",
    "https://instagram.com/artist/",
  ])("accepts allow-listed HTTPS links: %s", (url) => {
    expect(parsePortfolioLink(url)?.url).toBe(url);
  });

  it.each([
    "http://youtube.com/watch?v=abcdefghijk",
    "javascript:alert(1)",
    "data:text/html,hello",
    "https://unknown.example/track",
    "https://evil.youtube.com/watch?v=abcdefghijk",
    "https://user@youtube.com/watch?v=abcdefghijk",
  ])("rejects unsafe or unknown links: %s", (url) => {
    expect(parsePortfolioLink(url)).toBeNull();
  });

  it("extracts a YouTube video ID for a poster", () => {
    expect(parsePortfolioLink("https://youtube.com/shorts/abcdefghijk")).toEqual({
      url: "https://youtube.com/shorts/abcdefghijk",
      youtubeVideoId: "abcdefghijk",
    });
  });
});

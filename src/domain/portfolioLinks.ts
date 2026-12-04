export const PORTFOLIO_LINK_HOSTS = [
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "soundcloud.com",
  "open.spotify.com",
  "instagram.com",
] as const;

export interface ParsedPortfolioLink {
  url: string;
  youtubeVideoId?: string;
}

const youtubeVideoIdPattern = /^[A-Za-z0-9_-]{11}$/;

function youtubeVideoId(url: URL): string | undefined {
  let candidate: string | undefined;
  if (url.hostname === "youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0];
  } else if (url.pathname === "/watch") {
    candidate = url.searchParams.get("v") ?? undefined;
  } else {
    const parts = url.pathname.split("/").filter(Boolean);
    if (["embed", "shorts", "live"].includes(parts[0] ?? "")) candidate = parts[1];
  }
  return candidate && youtubeVideoIdPattern.test(candidate) ? candidate : undefined;
}

export function parsePortfolioLink(value: string): ParsedPortfolioLink | null {
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== "https:"
      || !PORTFOLIO_LINK_HOSTS.includes(url.hostname.toLowerCase() as typeof PORTFOLIO_LINK_HOSTS[number])
      || url.username
      || url.password
      || url.port
    ) return null;

    const parsed: ParsedPortfolioLink = { url: url.toString() };
    if (url.hostname.endsWith("youtube.com") || url.hostname === "youtu.be") {
      const id = youtubeVideoId(url);
      if (id) parsed.youtubeVideoId = id;
    }
    return parsed;
  } catch {
    return null;
  }
}

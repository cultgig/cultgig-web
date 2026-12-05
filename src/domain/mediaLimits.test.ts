import { describe, expect, it } from "vitest";
import { MEDIA_LIMITS, mediaAllowedFormats, mediaByteLimit, mediaDurationLimit, mediaKindForMime } from "./mediaLimits";

const MB = 1024 * 1024;

describe("media limits", () => {
  it("reads the kind from the MIME type, whatever its case", () => {
    expect(mediaKindForMime("IMAGE/JPEG")).toBe("image");
    expect(mediaKindForMime("video/quicktime")).toBe("video");
    expect(mediaKindForMime("audio/wave")).toBe("audio");
    expect(mediaKindForMime("image/svg+xml")).toBeNull();
    expect(mediaKindForMime("image/gif")).toBeNull();
  });

  it("allows no bytes and no duration for a kind the purpose doesn't take", () => {
    expect(mediaByteLimit("avatar", "image")).toBe(5 * MB);
    expect(mediaByteLimit("avatar", "video")).toBe(0);
    expect(mediaDurationLimit("portfolioVideo", "video")).toBe(60);
    expect(mediaDurationLimit("portfolioAudio", "audio")).toBe(180);
    expect(mediaDurationLimit("portfolioVideo", "image")).toBeUndefined();
    expect(mediaDurationLimit("cover", "image")).toBeUndefined();
  });

  it("lists only the formats each purpose accepts", () => {
    for (const purpose of Object.keys(MEDIA_LIMITS) as (keyof typeof MEDIA_LIMITS)[]) {
      const formats = mediaAllowedFormats(purpose);
      expect(formats.length, purpose).toBeGreaterThan(0);
      expect(formats.every((mime) => MEDIA_LIMITS[purpose].kinds.includes(mediaKindForMime(mime)!)), purpose).toBe(true);
    }
  });
});

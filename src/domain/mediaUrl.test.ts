import { describe, expect, it } from "vitest";
import { mediaUrl, cloudinaryVideoPosterUrl, resizedImageUrl } from "./mediaUrl";
import type { MediaWidth } from "./mediaLimits";

describe("Cloudinary media URLs", () => {
  it("only emits the fixed supported image widths", () => {
    for (const width of [320, 640, 1080] as const) {
      expect(mediaUrl("cultgig/test/photo", { kind: "image", w: width }, "my-cloud"))
        .toContain(`f_auto,q_auto,w_${width}`);
    }

    expect(() => mediaUrl("photo", { kind: "image", w: 321 as MediaWidth }, "my-cloud")).toThrow(
      "Unsupported Cloudinary delivery width.",
    );
  });

  it("asks for a smaller copy of our own images only", () => {
    const stored = mediaUrl("cultgig/test/photo", { kind: "image", w: 1080 }, "my-cloud");
    expect(resizedImageUrl(stored, 300)).toContain("f_auto,q_auto,w_320/cultgig/test/photo");
    expect(resizedImageUrl(stored, 640)).toContain("w_640/");
    expect(resizedImageUrl(stored, 4000)).toBe(stored);
    expect(resizedImageUrl("https://example.com/photo.jpg", 320)).toBe("https://example.com/photo.jpg");
  });

  it("delivers video without eager transformations and uses one fixed poster frame", () => {
    expect(mediaUrl("cultgig/test/clip", { kind: "video" }, "my-cloud"))
      .toBe("https://res.cloudinary.com/my-cloud/video/upload/cultgig/test/clip");
    expect(cloudinaryVideoPosterUrl("cultgig/test/clip", "my-cloud"))
      .toBe("https://res.cloudinary.com/my-cloud/video/upload/so_0,f_jpg,w_640/cultgig/test/clip.jpg");
  });
});

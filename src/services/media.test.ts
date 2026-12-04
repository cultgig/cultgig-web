import { afterEach, describe, expect, it, vi } from "vitest";
import { mediaByteLimit } from "@/domain/mediaLimits";
import { compressImage, validateMediaFile } from "./media";

class FakeImage {
  width = 4_000;
  height = 2_000;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    this.onload?.();
  }
}

describe("media validation and image compression", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("rejects SVG and GIF files before decoding", () => {
    expect(() => validateMediaFile(new File(["x"], "image.svg", { type: "image/svg+xml" }), "avatar"))
      .toThrow("Choose a JPG, PNG, WebP, MP4, MOV, WebM, MP3, M4A or WAV file.");
    expect(() => validateMediaFile(new File(["x"], "image.gif", { type: "image/gif" }), "portfolioImage"))
      .toThrow("Choose a JPG, PNG, WebP, MP4, MOV, WebM, MP3, M4A or WAV file.");
  });

  it("returns an image blob below its purpose-specific limit", async () => {
    const urlDescriptor = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:test-image" });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      callback(new Blob(["compressed"], { type: "image/jpeg" }));
    });

    try {
      const output = await compressImage(
        new File(["original"], "portrait.png", { type: "image/png" }),
        "avatar",
      );
      expect(output.type).toBe("image/jpeg");
      expect(output.size).toBeLessThanOrEqual(mediaByteLimit("avatar", "image"));
    } finally {
      if (urlDescriptor) Object.defineProperty(URL, "createObjectURL", urlDescriptor);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (revokeDescriptor) Object.defineProperty(URL, "revokeObjectURL", revokeDescriptor);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });
});

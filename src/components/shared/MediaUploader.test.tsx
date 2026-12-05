import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/domain/errors";
import { serviceStatus } from "@/lib/serviceStatus";
import type { Backend } from "@/services/backend";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { MediaUploader } from "./MediaUploader";

type Upload = Backend["media"]["upload"];
const done = { publicId: "p", url: "https://example.test/p.jpg", bytes: 1 };
const photo = (name = "a.jpg") => new File(["x"], name, { type: "image/jpeg" });

function show(upload: Upload, props: Partial<Parameters<typeof MediaUploader>[0]> = {}) {
  const onUploaded = vi.fn();
  const backend = { market: { snapshot: () => new Promise(() => {}), subscribe: () => () => {} }, media: { upload } } as unknown as Backend;
  render(
    <MarketplaceProvider backend={backend}>
      <MediaUploader purpose="portfolioImage" multiple onUploaded={onUploaded} {...props} />
    </MarketplaceProvider>,
  );
  return { onUploaded, input: screen.getByLabelText("Choose portfolio photos") };
}

afterEach(() => {
  cleanup();
  serviceStatus.reset();
});

describe("MediaUploader states", () => {
  it("shows progress, then hands over the finished upload", async () => {
    let finish!: () => void;
    const upload = vi.fn<Upload>((_file, _purpose, onProgress) => new Promise((resolve) => {
      onProgress?.(40);
      finish = () => resolve(done);
    }));
    const { onUploaded, input } = show(upload);
    await userEvent.upload(input, photo());
    expect(screen.getByRole("progressbar", { name: "Uploading a.jpg" })).toHaveAttribute("value", "40");
    await act(async () => finish());
    expect(onUploaded).toHaveBeenCalledWith(done, expect.any(File));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText("1 of 12 portfolio photos")).toBeInTheDocument();
  });

  it("keeps a failed file with its reason, and can try it again or remove it", async () => {
    const upload = vi.fn<Upload>()
      .mockRejectedValueOnce(new DomainError("invalid_input", "That photo is too large."))
      .mockRejectedValueOnce(new DomainError("invalid_input", "Still too large."))
      .mockResolvedValue(done);
    const { input } = show(upload);
    await userEvent.upload(input, photo());
    expect(await screen.findByRole("alert")).toHaveTextContent("That photo is too large.");
    await userEvent.click(screen.getByRole("button", { name: "Try again: upload a.jpg" }));
    expect(await screen.findByText("Still too large.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove a.jpg" }));
    expect(screen.queryByText("a.jpg")).not.toBeInTheDocument();
  });

  it("cancels an upload that is under way", async () => {
    const upload = vi.fn<Upload>((_file, _purpose, _progress, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new DOMException("Upload cancelled.", "AbortError")));
    }));
    const { onUploaded, input } = show(upload);
    await userEvent.upload(input, photo());
    await userEvent.click(screen.getByRole("button", { name: "Cancel a.jpg" }));
    await waitFor(() => expect(screen.queryByText("a.jpg")).not.toBeInTheDocument());
    expect(onUploaded).not.toHaveBeenCalled();
  });

  it("refuses more files than there is room for, without uploading", async () => {
    const upload = vi.fn<Upload>();
    const { input } = show(upload, { currentCount: 11 });
    await userEvent.upload(input, [photo("a.jpg"), photo("b.jpg")]);
    expect(screen.getByRole("alert")).toHaveTextContent("You can add 1 more portfolio photos.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("can be switched off", () => {
    expect(show(vi.fn<Upload>(), { disabled: true }).input).toBeDisabled();
  });
});

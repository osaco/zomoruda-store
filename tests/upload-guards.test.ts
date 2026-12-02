import { afterEach, describe, expect, it, vi } from "vitest";
import { validCheckoutChallenge, validUploadChallenge } from "@/features/uploads/verify-challenge";
import { catalogImageSize } from "@/lib/storefront-images";
import { hasImageSignature, readUploadForm } from "@/lib/image-upload";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("public and private image boundaries", () => {
  it("retains original URLs for historical images", () => {
    expect(catalogImageSize("/showcase/name-mug.webp", "small")).toBe("/showcase/name-mug.webp");
    const folder = "https://cdn.example/catalog/" + crypto.randomUUID() + "/";
    expect(catalogImageSize(folder + "large.webp", "small")).toBe(folder + "small.webp");
    expect(catalogImageSize(folder + "large.jpg", "medium")).toBe(folder + "medium.jpg");
  });
  it("enforces a streamed size cap even without a declared length", async () => {
    const request = new Request("http://localhost", { method: "POST", body: new Blob([new Uint8Array(70_000)]) });
    expect(await readUploadForm(request, 1024)).toBe("too-large");
    expect(await hasImageSignature(new File(["invalid"], "x.webp", { type: "image/webp" }))).toBe(false);
  });
  it("fails closed for an incomplete challenge configuration", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "test");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect(await validUploadChallenge("token", "example.test")).toBe(false);
  });
  it("checks both the action and merchant host on verified challenges", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "fixture");
    const stub = vi.fn();
    vi.stubGlobal("fetch", stub);
    for (const [action, hostname, valid] of [
      ["customer_upload", "example.test", true], ["different", "example.test", false],
      ["customer_upload", "other.test", false],
    ]) {
      stub.mockResolvedValueOnce(Response.json({ success: true, action, hostname }));
      expect(await validUploadChallenge("fixture-token", "example.test")).toBe(valid);
    }
  });
  it("enables checkout verification independently and rejects upload tokens", async () => {
    vi.stubEnv("NEXT_PUBLIC_CHECKOUT_TURNSTILE_SITE_KEY", "");
    vi.stubEnv("CHECKOUT_TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "upload-only");
    expect(await validCheckoutChallenge(undefined, "shop.test")).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_CHECKOUT_TURNSTILE_SITE_KEY", "checkout");
    expect(await validCheckoutChallenge("opaque", "shop.test")).toBe(false);
    vi.stubEnv("CHECKOUT_TURNSTILE_SECRET_KEY", "fixture");
    const verify = vi.fn().mockResolvedValueOnce(Response.json({ success: true, action: "customer_upload", hostname: "shop.test" }))
      .mockResolvedValueOnce(Response.json({ success: true, action: "checkout", hostname: "shop.test" }));
    vi.stubGlobal("fetch", verify);
    expect(await validCheckoutChallenge("opaque", "shop.test")).toBe(false);
    expect(await validCheckoutChallenge("opaque", "shop.test")).toBe(true);
  });
});

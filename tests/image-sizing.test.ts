import { describe, expect, it } from "vitest";
import { scaleImageDimensions } from "@/features/uploads/image-sizing";
import { catalogImageSize } from "@/lib/storefront-images";

describe("scaleImageDimensions", () => {
  it("scales landscape and portrait images without changing their aspect ratio", () => {
    expect(scaleImageDimensions(4000, 2000, 1600)).toEqual({ width: 1600, height: 800 });
    expect(scaleImageDimensions(1200, 2400, 1600)).toEqual({ width: 800, height: 1600 });
  });

  it("does not upscale images smaller than the requested maximum", () => {
    expect(scaleImageDimensions(600, 400, 1600)).toEqual({ width: 600, height: 400 });
  });

  it("rejects invalid dimensions", () => {
    expect(() => scaleImageDimensions(0, 10, 100)).toThrow(RangeError);
  });
});

it("reuses thumbnails from Supabase and R2 without changing legacy single-file URLs", () => {
  const family = "catalog/4c9ff919-f7e8-44ea-acba-5eaaa6306b82/";
  for (const prefix of ["https://db.example/storage/v1/object/public/products/", "https://media.example/legacy/", "https://media.example/"]) {
    expect(catalogImageSize(prefix + family + "large.webp", "small")).toBe(prefix + family + "small.webp");
    expect(catalogImageSize(prefix + family + "original.jpg", "small")).toBe(prefix + family + "original.jpg");
    expect(catalogImageSize(prefix + "old.webp", "small")).toBe(prefix + "old.webp");
  }
});

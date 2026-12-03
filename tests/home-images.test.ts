import { afterEach, expect, it, vi } from "vitest";

const { get, set } = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_SUPABASE_URL: "https://db.example" } }));
vi.mock("@/lib/data", () => ({ getRepos: () => ({ settings: { get, set } }) }));
vi.mock("@/lib/data/public-catalog", () => ({ invalidatePublicCatalog: vi.fn() }));
vi.mock("@/features/auth/session", () => ({ requireAdmin: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(path); } }));

import { saveHomeImages } from "@/features/settings/server/actions";

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

it("retains an existing R2 home image when switching uploads back to Supabase", async () => {
  vi.stubEnv("CATALOG_MEDIA_ORIGIN", "");
  const oldHero = "https://media.example/catalog/old-hero.webp";
  const newBox = "https://db.example/storage/v1/object/public/products/new-box.webp";
  get.mockResolvedValue(oldHero);
  const form = new FormData();
  form.set("hero", oldHero);
  form.set("box", newBox);

  await expect(saveHomeImages(form)).rejects.toThrow("images=saved");
  expect(set.mock.calls).toEqual([["home_hero_image", oldHero], ["home_box_image", newBox]]);

  set.mockClear();
  form.set("hero", "https://other.example/unknown.webp");
  await expect(saveHomeImages(form)).rejects.toThrow("images=invalid");
  expect(set).not.toHaveBeenCalled();
});

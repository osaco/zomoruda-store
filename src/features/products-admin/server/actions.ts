"use server";

import { invalidatePublicCatalog } from "@/lib/data/public-catalog";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getRepos } from "@/lib/data";
import { requireAdmin } from "@/features/auth/session";
import { toProductInput } from "../lib/parse";

export type ProductFormState = { error?: string };

export async function saveProduct(_: ProductFormState, form: FormData): Promise<ProductFormState> {
  const session = await requireAdmin("admin");
  const parsed = toProductInput(form);
  if (!parsed.ok) return { error: parsed.error };
  const id = String(form.get("id") ?? "");
  const repos = getRepos();
  const input = { ...parsed.data, actor: session.email };
  try {
    if (id) {
      const product = await repos.products.getById(id);
      if (!product) return { error: "المنتج غير موجود" };
      const version = form.get("stockVersion");
      if (typeof version !== "string" || !/^\d+$/.test(version)) return { error: "أعيدي تحميل صفحة المنتج قبل الحفظ." };
      await repos.products.update(id, { ...input, slug: product.slug, expectedStockVersion: Number(version) });
    } else {
      const base = input.slug || "gift";
      const slug = await repos.products.getBySlug(base) ? `${base}-${crypto.randomUUID().slice(0, 8)}` : base;
      await repos.products.create({ ...input, slug });
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (message.includes("STALE_INVENTORY")) return { error: "تغيّر المخزون منذ فتح النموذج. أعيدي تحميل الصفحة قبل الحفظ." };
    if (message.includes("RESERVED_STOCK")) return { error: "الكمية الفعلية لا يمكن أن تقل عن الكمية المحجوزة." };
    return { error: "تعذّر حفظ المنتج. تحقّقي من الخيارات والبيانات." };
  }
  await invalidatePublicCatalog();
  revalidatePath("/", "layout");
  redirect("/admin/products?saved=1");
}

export async function deleteProduct(form: FormData) {
  const session = await requireAdmin("admin");
  await getRepos().products.remove(String(form.get("id")), session.email);
  await invalidatePublicCatalog();
  revalidatePath("/", "layout");
  redirect("/admin/products");
}

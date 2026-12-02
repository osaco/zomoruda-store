"use server";

import { invalidatePublicCatalog } from "@/lib/data/public-catalog";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getRepos } from "@/lib/data";
import type { CrudRepository } from "@/lib/data/repositories";
import { requireAdmin } from "@/features/auth/session";
import { ENTITIES, isEntityName } from "./config";

export type EntityFormState = { error?: string };

function repoFor(entity: string) {
  if (!isEntityName(entity)) throw new Error("Unknown entity");
  return getRepos()[ENTITIES[entity].repo] as unknown as CrudRepository<{ id: string }>;
}

export async function saveEntity(_: EntityFormState, form: FormData): Promise<EntityFormState> {
  await requireAdmin("admin");
  const entity = String(form.get("_entity"));
  if (!isEntityName(entity)) return { error: "غير معروف" };
  const config = ENTITIES[entity];
  const raw = Object.fromEntries(config.fields.map((f) => [f.name, form.get(f.name) ?? undefined]));
  const parsed = config.schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const label = config.fields.find((f) => f.name === issue?.path[0])?.label;
    return { error: `${label ? `${label}: ` : ""}${issue?.message ?? "بيانات غير صحيحة"}` };
  }
  const id = String(form.get("_id") ?? "");
  try {
    const repo = repoFor(entity);
    if (id) {
      const existing = await repo.getById(id);
      const data = existing && "slug" in existing ? { ...parsed.data, slug: existing.slug } : parsed.data;
      await repo.update(id, data);
    } else {
      await repo.create((entity === "coupons" ? { ...parsed.data, usedCount: 0 } : parsed.data) as never);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (message.includes("COUPON_LIMIT_CONFLICT")) return { error: "حد الاستخدام أقل من العدد المستخدم والمحجوز." };
    if (message.includes("COUPON_CODE_IN_USE")) return { error: "هذا الرمز مرتبط بطلبات. أرشفيه لإنشاء رمز جديد." };
    return { error: "تعذّر الحفظ" };
  }
  await invalidatePublicCatalog();
  revalidatePath("/", "layout");
  redirect(`/admin/${entity}`);
}

export async function deleteEntity(form: FormData) {
  await requireAdmin("admin");
  const entity = String(form.get("_entity"));
  let failed = false;
  try {
    await repoFor(entity).remove(String(form.get("_id")));
  } catch {
    failed = true; // e.g. a category that still has products
  }
  await invalidatePublicCatalog();
  revalidatePath("/", "layout");
  redirect(`/admin/${entity}${failed ? "?error=delete" : ""}`);
}

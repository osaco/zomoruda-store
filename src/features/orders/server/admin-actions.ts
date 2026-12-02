"use server";

import { redirect } from "next/navigation";
import { invalidatePublicCatalog } from "@/lib/data/public-catalog";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getRepos } from "@/lib/data";
import { ORDER_STATUS_VALUES } from "@/types/enums";
import { requireAdmin } from "@/features/auth/session";

const schema = z.object({
  id: z.string().min(1),
  status: z.enum(ORDER_STATUS_VALUES),
  expected: z.enum(ORDER_STATUS_VALUES).optional(),
  note: z.string().trim().max(300).optional(),
});

function updateError(id: string, code: string): never {
  redirect("/admin/orders/" + encodeURIComponent(id) + "?updateError=" + code);
}

export async function updateOrderStatus(form: FormData) {
  const session = await requireAdmin();
  const parsed = schema.safeParse({ expected: form.get("expected") || undefined, id: form.get("id"), status: form.get("status"), note: form.get("note") || undefined });
  if (!parsed.success) return;
  const { id, status, note, expected } = parsed.data;
  const repos = getRepos();
  let updated;
  try {
    updated = await repos.orders.updateStatus(id, status, note ?? null, "admin:" + session.email, expected);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("ORDER_STOCK_CONFLICT")) updateError(id,"stock");
    if (message.includes("ORDER_COUPON_CONFLICT")) updateError(id,"coupon");
    if (message.includes("ORDER_INVALID_TRANSITION")) updateError(id,"transition");
    if (message.includes("ORDER_PAYMENT_CONFLICT")) updateError(id,"payment");
    console.error("[admin/orders] Could not update order");
    updateError(id,"unknown");
  }
  if (!updated) updateError(id,"stale");
  await invalidatePublicCatalog();
  revalidatePath("/admin", "layout");
}

export async function recordPayment(form: FormData) {
  const session = await requireAdmin("admin");
  const id = String(form.get("id") ?? "");
  if (!id) return;
  if (!await getRepos().orders.recordPayment(id, session.email)) updateError(id,"stale");
  revalidatePath("/admin", "layout");
}

export async function recordAdjustment(form: FormData) {
  const session = await requireAdmin("admin");
  const id = String(form.get("id") ?? "");
  const kind = form.get("kind");
  if (!id || (kind !== "refund" && kind !== "return")) return;
  const orders = getRepos().orders;
  const updated = kind === "refund" ? await orders.recordRefund(id,session.email) : await orders.recordReturn(id,session.email);
  if (!updated) updateError(id,"stale");
  if (kind === "return") await invalidatePublicCatalog();
  revalidatePath("/admin","layout");
}

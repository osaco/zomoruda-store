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

export async function updateOrderStatus(form: FormData) {
  const session = await requireAdmin();
  const parsed = schema.safeParse({ expected: form.get("expected") || undefined, id: form.get("id"), status: form.get("status"), note: form.get("note") || undefined });
  if (!parsed.success) return;
  const repos = getRepos();
  try {
    await repos.orders.updateStatus(parsed.data.id, parsed.data.status, parsed.data.note ?? null, "admin:" + session.email, parsed.data.expected);
  } catch (error) {
    if (error instanceof Error && error.message.includes("ORDER_STOCK_CONFLICT")) {
      redirect("/admin/orders/" + encodeURIComponent(parsed.data.id) + "?inventory=conflict");
    }
    throw error;
  }
  await invalidatePublicCatalog();
  revalidatePath("/admin", "layout");
}

export async function recordPayment(form: FormData) {
  const session = await requireAdmin("admin");
  const id = String(form.get("id") ?? "");
  if (id) await getRepos().orders.recordPayment(id, session.email);
  revalidatePath("/admin", "layout");
}

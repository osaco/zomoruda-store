import { expect, it, vi } from "vitest";
const { updateStatus, invalidate } = vi.hoisted(() => ({ updateStatus: vi.fn(), invalidate: vi.fn() }));
vi.mock("@/features/auth/session", () => ({ requireAdmin: async () => ({ email: "fixture" }) }));
vi.mock("@/lib/data", () => ({ getRepos: () => ({ orders: { updateStatus } }) }));
vi.mock("@/lib/data/public-catalog", () => ({ invalidatePublicCatalog: invalidate }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url:string) => { throw new Error(url); } }));
import { updateOrderStatus } from "@/features/orders/server/admin-actions";

it("distinguishes stale forms, stock conflicts and coupon conflicts", async () => {
  const form = new FormData();
  form.set("id","fixture");
  form.set("expected","cancelled");
  form.set("status","new");
  for (const [databaseError, expected] of [[null,"stale"],["ORDER_STOCK_CONFLICT","stock"],
    ["ORDER_COUPON_CONFLICT","coupon"],["ORDER_INVALID_TRANSITION","transition"],["ORDER_PAYMENT_CONFLICT","payment"]]) {
    if (databaseError) updateStatus.mockRejectedValueOnce(new Error(databaseError));
    else updateStatus.mockResolvedValueOnce(null);
    await expect(updateOrderStatus(form)).rejects.toThrow("updateError="+expected);
  }
  expect(invalidate).not.toHaveBeenCalled();
});

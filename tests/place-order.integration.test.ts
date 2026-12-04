/**
 * Integration: checkout server action against the demo data layer
 * (validation -> server re-pricing -> persistence -> stock/CRM/coupon side effects).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn(), get: vi.fn() }),
}));

const { trackOrderAction } = await import("@/features/orders/server/tracking-action");
const { placeOrder } = await import("@/features/checkout/server/actions");
const { getRepos } = await import("@/lib/data");
const { findOrderForTracking } = await import("@/features/orders/server/queries");
const { listProducts } = await import("@/features/catalog/server/queries");
const { env } = await import("@/lib/env");

describe("placeOrder (demo adapter)", () => {
  it("removes the last reserved unit from the storefront and debits it once on admin approval", async () => {
    const repos = getRepos();
    const product = (await repos.products.getBySlug("pearl-bracelet"))!;
    await repos.products.update(product.id, { ...product, stockQty: 1 });
    const search = { search: product.nameAr };
    expect((await listProducts(search)).total).toBe(1);

    const payload = {
      checkoutId: crypto.randomUUID(),
      customerName: "عميل تجريبي",
      customerPhone: "0597000107",
      fulfillment: "pickup",
      paymentMethod: "cash_on_delivery",
      items: [{ productId: product.id, quantity: 1, options: [] }],
    };
    vi.stubEnv("NEXT_PUBLIC_CHECKOUT_TURNSTILE_SITE_KEY", "test-site-key");
    vi.stubEnv("CHECKOUT_TURNSTILE_SECRET_KEY", "test-secret-key");
    const verify = vi.fn(async () => Response.json({
      success: true, action: "checkout", hostname: new URL(env.NEXT_PUBLIC_SITE_URL).hostname,
    }));
    vi.stubGlobal("fetch", verify);
    const result = await (async () => {
      try {
        expect((await placeOrder(payload)).ok).toBe(false);
        expect(verify).not.toHaveBeenCalled();
        return await placeOrder(payload, "test-token");
      } finally {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
      }
    })();
    expect(verify).toHaveBeenCalledWith("https://challenges.cloudflare.com/turnstile/v0/siteverify", expect.objectContaining({ method: "POST" }));
    if (!result.ok) throw new Error(result.error);
    expect((await repos.products.getById(product.id))).toMatchObject({ physicalStock: 1, reservedStock: 1, stockQty: 0 });
    expect((await listProducts(search)).total).toBe(0);
    expect((await repos.products.list({ ...search, includeInactive: true })).total).toBe(1);

    const order = (await repos.orders.getByNumber(result.data.orderNumber))!;
    expect(order.customerPhone).toBe("0597000107");
    await repos.orders.updateStatus(order.id, "confirmed", null, "admin:fixture", "new");
    await repos.orders.updateStatus(order.id, "confirmed", null, "admin:fixture", "confirmed");
    expect((await repos.products.getById(product.id))).toMatchObject({ physicalStock: 0, reservedStock: 0, stockQty: 0 });

    await repos.products.update(product.id, { ...product, stockQty: product.stockQty });
    expect((await listProducts(search)).total).toBe(1);
  });

  it("creates an order end to end", async () => {
    const repos = getRepos();
    const product = (await repos.products.getBySlug("name-necklace"))!;
    const zone = (await repos.zones.list())[0];
    const stockBefore = product.stockQty;

    const payload = {
      checkoutId: crypto.randomUUID(),
      customerName: "نور",
      customerPhone: "0597000111",
      fulfillment: "delivery",
      zoneId: zone.id,
      address: "غزة، الرمال",
      paymentMethod: "cash_on_delivery",
      couponCode: "GIFT5",
      items: [{ productId: product.id, quantity: 2, options: [{ nameAr: "اللون", valueAr: "روز جولد" }], customName: "نور", itemNote: "تغليف بسيط" }],
    };
    const res = await placeOrder(payload);
    const retry = await placeOrder({ ...payload, notes: "تعديل بعد انقطاع الاتصال" });
    expect(retry.ok && res.ok && retry.data.orderNumber === res.data.orderNumber).toBe(true);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.total).toBe((45 + 5) * 2 + zone.fee - 5);
    expect(res.data.whatsappUrl).toContain("wa.me/970567812644");
    expect(res.data.successUrl).toMatch(/^\/order\/ZM-\d{4}\?t=/);

    const order = await findOrderForTracking(res.data.orderNumber, "+970597000111");
    const token = new URL(res.data.successUrl, "https://fixture.invalid").searchParams.get("t")!;
    expect(new URL(res.data.whatsappUrl).searchParams.get("text")).toContain(`&t=${token}`);
    const confirmation = new FormData();
    confirmation.set("orderNumber", res.data.orderNumber);
    confirmation.set("intent", "confirm");
    const denied = await trackOrderAction({}, confirmation);
    expect(denied.order).toBeUndefined();
    expect(denied.error).toBeDefined();
    confirmation.set("token", token);
    expect((await trackOrderAction({}, confirmation)).order?.status).toBe("confirmed");
    expect((await trackOrderAction({}, confirmation)).order?.status).toBe("confirmed");

    expect(order?.items[0].customName).toBe("نور");
    expect(order?.items[0].itemNote).toBe("تغليف بسيط");
    expect(decodeURIComponent(res.data.whatsappUrl)).toContain("تغليف بسيط");
    expect(decodeURIComponent(res.data.whatsappUrl)).toContain("سلسال بالاسم × 2");
    const placed = (await repos.orders.getByNumber(res.data.orderNumber))!;
    expect(placed.inventoryState).toBe("held");
    expect((await repos.products.getById(product.id))!.stockQty).toBe(stockBefore); // Made to order.
    expect((await repos.customers.getByPhone("0597000111"))!.ordersCount).toBe(0);
    expect(await repos.coupons.getByCode("GIFT5")).toMatchObject({ usedCount: 0, reservedCount: 1 });
    expect(await findOrderForTracking(res.data.orderNumber, "0599999999")).toBeNull();

    await repos.orders.updateStatus(placed.id, "confirmed", null, "admin:fixture", "confirmed");
    expect((await repos.orders.getById(placed.id))?.inventoryState).toBe("approved");
    await repos.orders.updateStatus(placed.id, "preparing");
    await repos.orders.updateStatus(placed.id, "out_for_delivery");
    await repos.orders.updateStatus(placed.id, "delivered");
    expect((await repos.customers.getByPhone("0597000111"))).toMatchObject({ ordersCount: 1, totalSpent: res.data.total });
    expect(await repos.coupons.getByCode("GIFT5")).toMatchObject({ usedCount: 1, reservedCount: 0 });

    await expect(repos.orders.updateStatus(placed.id, "cancelled")).rejects.toThrow("ORDER_INVALID_TRANSITION");
    expect(await repos.orders.recordRefund(placed.id,"admin:fixture")).toBe(true);
    expect(await repos.orders.recordRefund(placed.id,"admin:fixture")).toBe(true);
    expect(await repos.orders.recordReturn(placed.id,"admin:fixture")).toBe(true);
    expect((await trackOrderAction({}, confirmation)).order?.status).toBe("delivered");
    expect((await repos.customers.getByPhone("0597000111"))).toMatchObject({ ordersCount: 1, totalSpent: 0 });
    expect(await repos.coupons.getByCode("GIFT5")).toMatchObject({ usedCount: 1, reservedCount: 0 });
  });

  it("rejects invalid phone and empty cart with field errors", async () => {
    const res = await placeOrder({ customerName: "x", customerPhone: "123", fulfillment: "pickup", paymentMethod: "cash_on_delivery", items: [] });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.fieldErrors?.customerPhone).toBeDefined();
    expect(res.fieldErrors?.items).toBeDefined();
  });

  it("refuses orders while paused", async () => {
    await getRepos().settings.set("orders_paused", "true");
    const product = (await getRepos().products.getBySlug("pearl-bracelet"))!;
    const res = await placeOrder({ customerName: "نور", customerPhone: "0597000111", fulfillment: "pickup", paymentMethod: "cash_on_delivery", items: [{ productId: product.id, quantity: 1, options: [] }] });
    expect(res.ok).toBe(false);
    await getRepos().settings.set("orders_paused", "false");
  });

  it("rejects 3rd order from the same phone number within the rate limit window", async () => {
    const product = (await getRepos().products.getBySlug("pearl-bracelet"))!;
    const payload = {
      customerName: "سارة",
      customerPhone: "0597222333",
      fulfillment: "pickup" as const,
      paymentMethod: "cash_on_delivery" as const,
      items: [{ productId: product.id, quantity: 1, options: [] }],
    };

    const first = await placeOrder(payload);
    expect(first.ok).toBe(true);

    const second = await placeOrder(payload);
    expect(second.ok).toBe(true);

    const third = await placeOrder(payload);
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.error).toContain("تم تجاوز عدد الطلبات المسموح به");
    }
  });

  it("preserves registered customer name on repeated checkout with same phone", async () => {
    const repos = getRepos();
    const product = (await repos.products.getBySlug("pearl-bracelet"))!;
    const phone = "0598888777";

    const res1 = await placeOrder({
      customerName: "فاطمة الأصلية",
      customerPhone: phone,
      fulfillment: "pickup",
      paymentMethod: "cash_on_delivery",
      items: [{ productId: product.id, quantity: 1, options: [] }],
    });
    expect(res1.ok).toBe(true);

    const customerBefore = await repos.customers.getByPhone(phone);
    expect(customerBefore?.name).toBe("فاطمة الأصلية");

    // Second checkout with same phone but different name
    const res2 = await placeOrder({
      customerName: "اسم بديل مؤقت",
      customerPhone: phone,
      fulfillment: "pickup",
      paymentMethod: "cash_on_delivery",
      items: [{ productId: product.id, quantity: 1, options: [] }],
    });
    expect(res2.ok).toBe(true);

    const customerAfter = await repos.customers.getByPhone(phone);
    expect(customerAfter?.name).toBe("فاطمة الأصلية");
  });
  it("routes checkout to the configured number and rejects the eleventh redemption", async () => {
    const repos = getRepos();
    const product = (await repos.products.getBySlug("pearl-bracelet"))!;
    await repos.coupons.create({
      code: "TENONLY", type: "percent", value: 10, usageLimit: 10, usedCount: 0,
      minOrder: null, maxDiscount: null, startsAt: null, endsAt: null, isActive: true,
    });
    await repos.settings.set("order_whatsapp_number", "15551234567");
    for (let i = 0; i < 11; i++) {
      const result = await placeOrder({
        customerName: "زبونة",
        customerPhone: `05973456${String(i).padStart(2, "0")}`,
        fulfillment: "pickup", paymentMethod: "cash_on_delivery", couponCode: "TENONLY",
        items: [{ productId: product.id, quantity: 1, options: [] }],
      });
      if (i < 10) expect(result).toMatchObject({ ok: true, data: { whatsappUrl: expect.stringContaining("wa.me/15551234567") } });
      else expect(result).toMatchObject({ ok: false, error: "استخدامات الكود المتبقية محجوزة لطلبات قيد المعالجة" });
    }
    expect((await repos.coupons.getByCode("TENONLY"))?.reservedCount).toBe(10);
  });

});

"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { invalidatePublicCatalog } from "@/lib/data/public-catalog";
import { revalidatePath } from "next/cache";
import { getRepos } from "@/lib/data";
import { env } from "@/lib/env";
import { normalizePsPhone } from "@/lib/phone";
import { fail, fieldErrorsFrom, ok, type Result } from "@/lib/result";
import { whatsappLink } from "@/lib/site";
import { orderWhatsappMessage } from "@/features/orders/lib/whatsapp-message";
import { getStoreSettings } from "@/features/settings/server/queries";
import { checkCoupon } from "../lib/coupon";
import { buildOrder } from "../lib/build-order";
import { checkoutSchema } from "../schemas";
import { calculateSubtotal } from "@/lib/pricing";
import type { Order } from "@/types/db";
import { ORDER_ACCESS_TOKEN_TTL, sign, signOrderAccessToken, trackingCookieName } from "@/lib/signing";
import { getRequestIp, isRateLimited } from "@/lib/rate-limit";
import { canPlaceUnconfirmedOrder } from "../lib/unconfirmed-order-limit";
import { validCheckoutChallenge } from "@/features/uploads/verify-challenge";

export type PlacedOrder = { orderNumber: string; total: number; whatsappUrl: string; successUrl: string };

const couponPreviewSchema = z.object({
  code: z.string().trim().min(1).max(30),
  lines: z.array(z.object({
    price: z.number().finite().min(0).max(100_000),
    quantity: z.number().int().min(1).max(50),
    options: z.array(z.object({ priceDelta: z.number().finite().min(-100_000).max(100_000) })).max(10),
  })).min(1).max(50),
});

async function confirmation(order: Order, orderWhatsappNumber: string) {
    const token = signOrderAccessToken(order.orderNumber);
    (await cookies()).set(trackingCookieName(order.orderNumber), token, {
      path: "/track",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: ORDER_ACCESS_TOKEN_TTL / 1000,
    });
    return ok({
      orderNumber: order.orderNumber,
      total: order.total,
      whatsappUrl: whatsappLink(orderWhatsappMessage(order, env.NEXT_PUBLIC_SITE_URL, token), orderWhatsappNumber),
      successUrl: `/order/${order.orderNumber}?t=${token}`,
    });
}

/** Creates an order: validate -> re-price on the server -> persist -> WhatsApp handoff URL. */
export async function placeOrder(raw: unknown, challengeToken?: string): Promise<Result<PlacedOrder>> {
  const parsed = checkoutSchema.safeParse(raw);
  if (!parsed.success) return fail("بيانات الطلب غير صالحة", fieldErrorsFrom(parsed.error.issues));
  const input = parsed.data;

  const prefix = input.draftId ? sign("upload:" + input.draftId) : null;
  const validAttachment = (path: string | null | undefined, kind: string) => {
    if (!path) return true;
    const base = (getRepos().mode === "demo" ? "demo/" : "") + kind + "/draft/" + prefix + "/";
    return prefix && path.startsWith(base) && /^[a-f0-9-]{36}\.(jpg|png|webp|avif|heic|heif)$/.test(path.slice(base.length));
  };
  if (!validAttachment(input.receiptPath, "receipts") || input.items.some(i => !validAttachment(i.photoPath, "photos")))
    return fail("أعيدي رفع المرفق لهذه السلة قبل تأكيد الطلب.");

  const phoneForLimit = normalizePsPhone(input.customerPhone);
  if (!phoneForLimit) return fail("رقم الجوال غير صحيح");
  const checkoutKey = input.checkoutId ? sign("checkout:v2:" + input.checkoutId + ":" + phoneForLimit) : crypto.randomUUID();
  try {
    const ip = await getRequestIp();
    const ipLimited = await isRateLimited("checkout-ip", ip, 30, 10 * 60);
    if (!ipLimited && input.checkoutId) {
      const previous = await getRepos().orders.byCheckoutKey(checkoutKey, sign("checkout:" + JSON.stringify(input)));
      if (previous) return confirmation(previous, (await getStoreSettings()).orderWhatsappNumber);
    }
    if (ipLimited) return fail("تم تجاوز عدد الطلبات المسموح به. يرجى الانتظار والمحاولة لاحقاً.");
    if (!(await validCheckoutChallenge(challengeToken, new URL(env.NEXT_PUBLIC_SITE_URL).hostname))) {
      return fail("تعذّر التحقق من الطلب. أكملي التحقق وحاولي مجدداً.");
    }
    if (await isRateLimited("checkout-phone", phoneForLimit, 2, 10 * 60)) {
      return fail("تم تجاوز عدد الطلبات المسموح به. يرجى الانتظار والمحاولة لاحقاً.");
    }
  } catch {
    return fail("تعذر التحقق من الطلب حالياً. يرجى المحاولة بعد قليل.");
  }

  try {
    const repos = getRepos();
    const pendingOrders = await repos.orders.countPending(phoneForLimit);
    if (!canPlaceUnconfirmedOrder(pendingOrders)) {
      return fail("لديك طلبان بانتظار التأكيد. تواصلي معنا على واتساب أو انتظري تحديث الطلبات السابقة قبل إنشاء طلب جديد.");
    }

    const settings = await getStoreSettings();
    if (settings.ordersPaused) return fail(settings.ordersPausedMessage);

    const [products, zone, coupon] = await Promise.all([
      repos.products.getManyByIds([...new Set(input.items.map((i) => i.productId))]),
      input.fulfillment === "delivery" && input.zoneId ? repos.zones.getById(input.zoneId) : Promise.resolve(null),
      input.couponCode ? repos.coupons.getByCode(input.couponCode) : Promise.resolve(null),
    ]);

    const built = buildOrder({ input, products, zone, coupon, customer: null });
    if (!built.ok) return fail(built.error);

    const phone = normalizePsPhone(input.customerPhone)!;
    const order = await repos.orders.placeCheckoutOrder(
      { ...built.order, customerId: null },
      { name: input.customerName, phone },
      built.couponId,
      checkoutKey,
    );
    if (!order) return fail("تغيّر المخزون أو انتهت صلاحية الكوبون أثناء إتمام الطلب. راجعي السلة وحاولي مرة أخرى.");

    await invalidatePublicCatalog();
    revalidatePath("/admin", "layout");
    return confirmation(order, settings.orderWhatsappNumber);
  } catch (error) {
    if (error instanceof Error && error.message === "PENDING_LIMIT") return fail("لديك طلبان بانتظار التأكيد.");
    if (error instanceof Error && error.message === "ATTACHMENT_LIMIT") return fail("حد مرفقات الطلب 12 ملفاً ومجموع 16 ميجابايت.");
    if (error instanceof Error && error.message === "ATTACHMENT_EXPIRED") return fail("انتهت صلاحية المرفق. ارفعيه من جديد.");
    console.error("[checkout] Failed to place order");
    return fail("تعذر إتمام الطلب حالياً. لم يتم تأكيده، يرجى المحاولة بعد قليل.");
  }
}

/** Live coupon preview in the checkout form (the order action re-checks it). */
export async function previewCoupon(code: string, lines: { price: number; quantity: number; options: { priceDelta: number }[] }[]) {
  const parsed = couponPreviewSchema.safeParse({ code, lines });
  if (!parsed.success) return { ok: false as const, error: "بيانات الكوبون غير صالحة" };
  try {
    const ip = await getRequestIp();
    if (await isRateLimited("coupon-preview-ip", ip, 60, 10 * 60)) {
      return { ok: false as const, error: "حاولي التحقق من الكوبون بعد قليل" };
    }
  } catch {
    return { ok: false as const, error: "تعذر التحقق من الكوبون حالياً" };
  }
  try {
    const coupon = await (await getRepos()).coupons.getByCode(parsed.data.code);
    const subtotal = calculateSubtotal(parsed.data.lines.map((l) => ({ ...l, options: l.options.map((o) => ({ nameAr: "", valueAr: "", priceDelta: o.priceDelta })) })));
    const check = checkCoupon(coupon, subtotal);
    return check.ok ? { ok: true as const, discount: check.discount, code: check.coupon.code } : { ok: false as const, error: check.reason };
  } catch {
    console.error("[checkout] Failed to preview coupon");
    return { ok: false as const, error: "تعذر التحقق من الكوبون حالياً" };
  }
}

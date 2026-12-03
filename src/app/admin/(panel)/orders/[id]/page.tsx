import Image from "next/image";
import { AdvanceOrder } from "@/features/orders/components/AdvanceOrder";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { getRepos } from "@/lib/data";
import { env } from "@/lib/env";
import { formatDate, formatPrice } from "@/lib/format";
import { toInternational } from "@/lib/phone";
import { catalogImageSize, getOrderImageUrl } from "@/lib/storefront-images";
import { FULFILLMENT_LABELS_AR, ORDER_STATUS_LABELS_AR, PAYMENT_METHOD_LABELS_AR } from "@/types/enums";
import { AdminPageTitle, inputCls } from "@/features/admin/components/ui";
import { OrderStatusBadge } from "@/features/orders/components/OrderStatusBadge";
import { StatusTimeline } from "@/features/orders/components/StatusTimeline";
import { customerStatusWhatsappMessage } from "@/features/orders/lib/whatsapp-message";
import { requireAdmin } from "@/features/auth/session";
import { nextOrderStatuses } from "@/features/orders/lib/status-transitions";
import { recordAdjustment, recordPayment, updateOrderStatus } from "@/features/orders/server/admin-actions";

const updateErrors: Record<string,string> = {
  stale: "تغيّرت حالة الطلب منذ فتح الصفحة. راجعي الحالة الحالية وحاولي مرة ثانية.",
  stock: "يتعذّر استرجاع الطلب بسبب تغيّر توفر منتج أو عدم كفاية الكمية.",
  coupon: "يتعذّر استرجاع الطلب بسبب الكوبون أو حد استخدامه.",
  transition: "هذا الانتقال غير مسموح من الحالة الحالية.",
  payment: "الطلب محصّل. راجعي الاسترداد المالي قبل الإلغاء.",
  unknown: "تعذّر تحديث الطلب حالياً. أعيدي المحاولة.",
};

export default async function AdminOrderDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ updateError?: string }> }) {
  const [session, { id }, feedback] = await Promise.all([requireAdmin(), params, searchParams]);
  const order = await getRepos().orders.getById(id);
  if (!order) notFound();

  const error = feedback.updateError ? updateErrors[feedback.updateError] : undefined;
  const nextStatuses = nextOrderStatuses(order);
  const phoneIntl = toInternational(order.customerPhone);
  const waCustom = `https://wa.me/${phoneIntl}?text=${encodeURIComponent(`مرحباً ${order.customerName} 💜 بخصوص طلبك ${order.orderNumber} من زُمُرّدة:`)}`;

  const statusActions: { status: "confirmed" | "preparing" | "out_for_delivery" | "delivered" | "cancelled"; label: string }[] = [
    { status: "confirmed", label: "إشعار التأكيد" },
    { status: "preparing", label: "إشعار التجهيز" },
    { status: "out_for_delivery", label: order.fulfillment === "pickup" ? "جاهز للاستلام" : "خرج للتوصيل" },
    { status: "delivered", label: "إشعار التسليم" },
    { status: "cancelled", label: "إشعار الإلغاء" },
  ];

  return (
    <>
      <AdminPageTitle title={`الطلب ${order.orderNumber}`} />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          <section className="card p-5">
            <h2 className="mb-3 font-heading font-bold">المنتجات</h2>
            <ul className="divide-y divide-primary/5">
              {order.items.map((item, i) => (
                <li key={i} className="flex gap-3 py-3">
                  <Image src={catalogImageSize(getOrderImageUrl(item.imageUrl), "small")} alt="" width={56} height={56} sizes="56px" className="rounded-image bg-primary-light object-contain p-1" />
                  <div className="flex-1 text-sm">
                    <p className="font-bold">{item.nameAr} × {item.quantity}</p>
                    {item.giftBoxId && item.giftBoxName && <p className="text-xs font-medium text-primary">داخل بوكس: {item.giftBoxName}</p>}
                    {item.options.map((o) => <p key={o.nameAr} className="text-xs text-muted">{o.nameAr}: {o.valueAr}</p>)}
                    {item.customName && <p className="text-xs">الاسم: <strong>{item.customName}</strong></p>}
                    {item.itemNote && <p className="break-words text-xs">ملاحظة القطعة: {item.itemNote}</p>}
                    {item.cardMessage && <p className="text-xs">رسالة الكرت: {item.cardMessage}</p>}
                    {item.photoPath && <a href={`/admin/files?path=${encodeURIComponent(item.photoPath)}`} target="_blank" className="text-xs text-primary underline">عرض الصورة المطلوب طباعتها</a>}
                  </div>
                  <span className="font-bold">{formatPrice(item.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-3 space-y-1 border-t border-primary/10 pt-3 text-sm">
              <div className="flex justify-between"><dt>المجموع</dt><dd>{formatPrice(order.subtotal)}</dd></div>
              <div className="flex justify-between"><dt>التوصيل</dt><dd>{formatPrice(order.deliveryFee)}</dd></div>
              {order.discount > 0 && <div className="flex justify-between text-success"><dt>خصم {order.couponCode}</dt><dd>-{formatPrice(order.discount)}</dd></div>}
              <div className="flex justify-between font-bold text-primary"><dt>الإجمالي</dt><dd>{formatPrice(order.total)}</dd></div>
            </dl>
          </section>
          <section className="card grid gap-3 p-5 text-sm sm:grid-cols-2">
            <p><span className="text-muted">الزبون: </span><Link href={`/admin/customers?q=${order.customerPhone}`} className="font-bold text-primary">{order.customerName}</Link></p>
            <p><span className="text-muted">الجوال: </span><span dir="ltr">{order.customerPhone}</span></p>
            <p><span className="text-muted">الاستلام: </span>{FULFILLMENT_LABELS_AR[order.fulfillment]} {order.zoneNameAr && `- ${order.zoneNameAr}`}</p>
            <p><span className="text-muted">العنوان: </span>{order.address ?? "—"}</p>
            <p><span className="text-muted">الموعد: </span>{order.deliveryDate ?? "—"} {order.timeSlot}</p>
            <p><span className="text-muted">الدفع: </span>{PAYMENT_METHOD_LABELS_AR[order.paymentMethod]}</p>
            {order.receiptPath && <p className="sm:col-span-2"><span className="text-muted">الإيصال: </span><a href={`/admin/files?path=${encodeURIComponent(order.receiptPath)}`} target="_blank" className="text-primary underline">عرض الإيصال</a></p>}
            {order.notes && <p className="sm:col-span-2"><span className="text-muted">ملاحظات: </span>{order.notes}</p>}
            <p className="text-muted sm:col-span-2">أُنشئ: {formatDate(order.createdAt, true)}</p>
            <a
              href={`https://wa.me/${phoneIntl}?text=${encodeURIComponent(`مرحباً ${order.customerName}، بخصوص طلبك رقم ${order.orderNumber} بقيمة ${formatPrice(order.total)}. هل تؤكدين الطلب؟`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary min-h-11 sm:col-span-2"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> مراسلة الزبون لتأكيد الطلب
            </a>
          </section>
        </div>
        <aside className="space-y-6">
          <section className="card space-y-4 p-5">
            <div className="flex items-center justify-between"><h2 className="font-heading font-bold">الحالة</h2><OrderStatusBadge status={order.status} /></div>
            {typeof error === "string" && <p role="alert" className="text-danger">{error}</p>}
            {order.inventoryState === "legacy" && (order.status === "cancelled" || order.returnedAt) &&
              <p className="text-sm text-muted">طلب تاريخي. طابقي الكمية الفعلية يدويًا مع سجل المخزون.</p>}
            <AdvanceOrder order={order} />
            {order.paymentMethod === "bank_transfer" && order.status !== "cancelled" && (
              order.collectedAt ? <p className="text-sm text-success">تم تسجيل استلام التحويل</p>
                : session.role === "admin" && <form action={recordPayment}>
                    <input type="hidden" name="id" value={order.id} />
                    <button className="btn-secondary">تأكيد استلام التحويل</button>
                  </form>
            )}
            {session.role === "admin" && <>
              {order.refundedAt ? <p className="text-sm text-muted">تم تسجيل الاسترداد المالي</p> :
                order.collectedAt && <details>
                  <summary className="cursor-pointer text-sm text-primary">تسجيل استرداد كامل</summary>
                  <form action={recordAdjustment}>
                    <input type="hidden" name="id" value={order.id} />
                    <p className="text-sm">سجّلي العملية بعد إرجاع المبلغ فعليًا للزبون.</p>
                    <button name="kind" value="refund" className="btn-secondary">تأكيد تسجيل الاسترداد</button>
                  </form>
                </details>}
              {order.returnedAt ? <p className="text-sm text-muted">تم تسجيل المرتجع</p> :
                order.status === "delivered" && <details>
                  <summary className="cursor-pointer text-sm text-primary">تسجيل مرتجع كامل</summary>
                  <form action={recordAdjustment}>
                    <input type="hidden" name="id" value={order.id} />
                    <p className="text-sm">أكّدي بعد استلام كل القطع الصالحة للإرجاع للمخزون.</p>
                    <button name="kind" value="return" className="btn-secondary">تأكيد استلام المرتجع</button>
                  </form>
                </details>}
            </>}
            {nextStatuses.length > 0 && <form action={updateOrderStatus} className="space-y-2">
              <input type="hidden" name="id" value={order.id} />
              <input type="hidden" name="expected" value={order.status} />
              <select name="status" defaultValue={nextStatuses[0]} className={inputCls} aria-label="الحالة الجديدة">
                {nextStatuses.map((s) => <option key={s} value={s}>{ORDER_STATUS_LABELS_AR[s]}</option>)}
              </select>
              <input name="note" placeholder="ملاحظة (اختياري)" className={inputCls} />
              <button className="btn-primary w-full !py-2">تحديث الحالة</button>
            </form>}

            <div className="space-y-2 border-t border-primary/10 pt-3">
              <p className="text-xs font-bold text-muted">إشعار الزبون عبر واتساب:</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {statusActions.map((action) => {
                  const msg = customerStatusWhatsappMessage(order, action.status, env.NEXT_PUBLIC_SITE_URL);
                  const url = `https://wa.me/${phoneIntl}?text=${encodeURIComponent(msg)}`;
                  const isCurrent = order.status === action.status;
                  return (
                    <a
                      key={action.status}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex items-center justify-center gap-1 rounded-input border px-2 py-2 font-medium transition ${
                        isCurrent
                          ? "border-emerald bg-emerald text-white"
                          : "border-primary/15 bg-surface text-ink hover:border-emerald hover:text-emerald"
                      }`}
                      title={action.label}
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>{action.label}</span>
                    </a>
                  );
                })}
              </div>
              <a
                href={waCustom}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary w-full !py-1.5 text-xs text-muted hover:text-ink justify-center"
              >
                محادثة مخصصة مع الزبون
              </a>
            </div>
          </section>
          <section className="card p-5"><StatusTimeline order={order} /></section>
        </aside>
      </div>
    </>
  );
}

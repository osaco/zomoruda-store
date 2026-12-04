import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { orderArchiveCutoff } from "@/features/orders/lib/order-retention";
import type { Id, OrderStatus, Product } from "@/types/db";
import {
  paginate,
  type CrudRepository,
  type Paginated,
  type ProductInput,
  type Repositories,
} from "../repositories";
import {
  fromBanner,
  fromCategory,
  fromCoupon,
  fromOccasion,
  fromZone,
  ORDER_SELECT,
  PRODUCT_SELECT,
  toBanner,
  toCategory,
  toCoupon,
  toCustomer,
  toOccasion,
  toOrder,
  toProduct,
  toZone,
} from "./mappers";

type Row = Record<string, unknown>;
const orderableFilter = "availability.eq.made_to_order,and(availability.eq.in_stock,available_qty.gt.0)";

/** Quote user-provided text as a PostgREST filter literal, not filter syntax. */
function ilikeSearchPattern(input: string): string {
  const literal = input.trim().slice(0, 120)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, "\\\"")
    .replace(/[%_*]/g, "\\$&");
  return `"%${literal}%"`;
}

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Supabase: ${result.error.message}`);
  return result.data;
}

function crud<T extends { id: Id }>(
  db: () => SupabaseClient,
  table: string,
  toDomain: (r: Row) => T,
  fromDomain: (v: Partial<T>) => Row,
  ordered = true,
): CrudRepository<T> {
  return {
    async list(options) {
      let query = db().from(table).select("*");
      if (!options?.includeInactive) query = query.eq("is_active", true);
      if (ordered) query = query.order("sort_order");
      return (check(await query) as Row[]).map(toDomain);
    },
    async getById(id) {
      const data = check(await db().from(table).select("*").eq("id", id).maybeSingle());
      return data ? toDomain(data as Row) : null;
    },
    async create(input) {
      const data = check(await db().from(table).insert(fromDomain(input as Partial<T>)).select("*").single());
      return toDomain(data as Row);
    },
    async update(id, input) {
      const data = check(await db().from(table).update(fromDomain(input as Partial<T>)).eq("id", id).select("*").maybeSingle());
      return data ? toDomain(data as Row) : null;
    },
    async remove(id) {
      check(await db().from(table).delete().eq("id", id));
    },
  };
}

const productRow = (p: ProductInput): Row => ({
  name_ar: p.nameAr,
  slug: p.slug,
  description_ar: p.descriptionAr,
  price: p.price,
  compare_at_price: p.compareAtPrice,
  category_id: p.categoryId,
  stock_qty: p.stockQty,
  availability: p.availability,
  is_featured: p.isFeatured,
  is_new: p.isNew,
  is_active: p.isActive,
  allow_name: p.allowName,
  name_required: p.nameRequired,
  name_price: p.namePrice,
  allow_card_message: p.allowCardMessage,
  card_message_required: p.cardMessageRequired,
  card_message_price: p.cardMessagePrice,
  allow_photo_upload: p.allowPhotoUpload,
  photo_required: p.photoRequired,
  photo_price: p.photoPrice,
  is_gift_box: p.isGiftBox,
  gift_box_capacity: p.giftBoxCapacity,
  gift_box_product_ids: p.giftBoxProductIds ?? null,
  allow_in_gift_box: p.allowInGiftBox,
});

export function createSupabaseRepositories(): Repositories {
  const db = supabaseAdmin;

  const categories = crud(db, "categories", toCategory, fromCategory);
  const occasions = crud(db, "occasions", toOccasion, fromOccasion);
  const coupons = crud(db, "coupons", toCoupon, fromCoupon, false);

  async function idForSlug(table: string, slug: string) {
    const data = check(await db().from(table).select("id").eq("slug", slug).maybeSingle()) as Row | null;
    return data ? String(data.id) : null;
  }

  async function saveProduct(id: Id | null, input: ProductInput) {
    const result = await db().rpc("save_catalog_product", {
      p_id: id, p_product: { ...productRow(input), inventory_version: input.expectedStockVersion, actor: input.actor }, p_images: input.images,
      p_options: input.options, p_occasions: input.occasionIds,
    });
    return check(result) as string | null;
  }

  return {
    mode: "supabase",
    categories: {
      ...categories,
      async getBySlug(slug) {
        const data = check(await db().from("categories").select("*").eq("slug", slug).maybeSingle());
        return data ? toCategory(data as Row) : null;
      },
    },
    occasions: {
      ...occasions,
      async getBySlug(slug) {
        const data = check(await db().from("occasions").select("*").eq("slug", slug).maybeSingle());
        return data ? toOccasion(data as Row) : null;
      },
    },
    zones: crud(db, "delivery_zones", toZone, fromZone),
    banners: crud(db, "banners", toBanner, fromBanner),
    coupons: {
      ...coupons,
      async remove(id) {
        check(await db().from("coupons").update({ is_active: false }).eq("id", id));
      },
      async getByCode(code) {
        const data = check(await db().from("coupons").select("*").eq("code", code.trim().toUpperCase()).maybeSingle());
        return data ? toCoupon(data as Row) : null;
      },
    },
    products: {
      async occasionShowcases() {
        const pairs = check(await db().rpc("occasion_showcase_ids")) as { occasion_id: string; product_id: string }[];
        const ids = [...new Set(pairs.map(pair => pair.product_id))];
        const products = new Map<string, Product>();
        for (let i = 0; i < ids.length; i += 50) {
          const rows = check(await db().from("products").select(PRODUCT_SELECT)
            .in("id", ids.slice(i, i + 50)).eq("is_active", true).or(orderableFilter));
          for (const row of rows as Row[]) {
            const product = toProduct(row);
            products.set(product.id, product);
          }
        }
        const result: Record<string, Product[]> = {};
        for (const pair of pairs) {
          const product = products.get(pair.product_id);
          if (product?.isActive) (result[pair.occasion_id] ??= []).push(product);
        }
        return result;
      },
      async list(query = {}): Promise<Paginated<Product>> {
        const page = query.page ?? 1;
        const perPage = query.perPage ?? 12;
        let q = db().from("products").select(query.occasionSlug ? PRODUCT_SELECT + ", matching:product_occasions!inner(occasion_id)" : PRODUCT_SELECT, { count: "exact" });
        if (!query.includeInactive) q = q.eq("is_active", true);
        if (query.orderableOnly) q = q.or(orderableFilter);
        if (query.categorySlug) {
          const id = await idForSlug("categories", query.categorySlug);
          if (!id) return paginate([], page, perPage);
          q = q.eq("category_id", id);
        }
        if (query.occasionSlug) {
          const id = await idForSlug("occasions", query.occasionSlug);
          if (!id) return paginate([], page, perPage);
          q = q.eq("matching.occasion_id", id);
        }
        if (query.search) {
          const pattern = ilikeSearchPattern(query.search);
          q = q.or(`name_ar.ilike.${pattern},description_ar.ilike.${pattern}`);
        }
        if (query.featured) q = q.eq("is_featured", true);
        if (query.isNew) q = q.eq("is_new", true);
        if (query.onSale) q = q.not("compare_at_price", "is", null);
        if (query.availability === "in_stock") q = q.eq("availability","in_stock").gt("available_qty",0);
        if (query.availability === "out_of_stock") q = q.or("availability.eq.out_of_stock,and(availability.eq.in_stock,available_qty.eq.0)");
        if (query.availability === "made_to_order") q = q.eq("availability","made_to_order");
        if (query.giftBoxesOnly) q = q.eq("is_gift_box", true);
        if (query.giftBoxEligible) q = q.eq("allow_in_gift_box", true);
        if (query.minPrice !== undefined) q = q.gte("price", query.minPrice);
        if (query.maxPrice !== undefined) q = q.lte("price", query.maxPrice);
        const sort = query.sort ?? "newest";
        q =
          sort === "price_asc" ? q.order("price") :
          sort === "price_desc" ? q.order("price", { ascending: false }) :
          sort === "best_selling" ? q.order("sold_count", { ascending: false }) :
          q.order("created_at", { ascending: false });
        const from = (page - 1) * perPage;
        const result = await q.range(from, from + perPage - 1);
        const rows = check(result) as unknown as Row[];
        const total = result.count ?? rows.length;
        return { items: rows.map(toProduct), total, page, perPage, pageCount: Math.max(1, Math.ceil(total / perPage)) };
      },
      async getById(id) {
        const data = check(await db().from("products").select(PRODUCT_SELECT).eq("id", id).maybeSingle());
        return data ? toProduct(data as Row) : null;
      },
      async getBySlug(slug) {
        const data = check(await db().from("products").select(PRODUCT_SELECT).eq("slug", slug).maybeSingle());
        return data ? toProduct(data as Row) : null;
      },
      async getManyByIds(ids) {
        if (!ids.length) return [];
        return (check(await db().from("products").select(PRODUCT_SELECT).in("id", ids)) as Row[]).map(toProduct);
      },
      async featured(limit = 8) {
        return (check(await db().from("products").select(PRODUCT_SELECT).eq("is_active", true).eq("is_featured", true)
          .or(orderableFilter).order("sold_count", { ascending: false }).limit(limit)) as Row[]).map(toProduct);
      },
      async newest(limit = 8) {
        return (check(await db().from("products").select(PRODUCT_SELECT).eq("is_active", true)
          .or(orderableFilter).order("created_at", { ascending: false }).limit(limit)) as Row[]).map(toProduct);
      },
      async lowStock() {
        const rows = check(await db().from("products").select("id,name_ar,available_qty")
          .eq("is_active",true).eq("availability","in_stock").lte("available_qty",5).order("available_qty").limit(10));
        return (rows ?? []).map(row => ({ id: row.id, nameAr: row.name_ar, stockQty: row.available_qty }));
      },
      async related(productId, limit = 4, knownCategoryId) {
        const categoryId = knownCategoryId ?? (await this.getById(productId))?.categoryId;
        if (!categoryId) return [];
        return (check(await db().from("products").select(PRODUCT_SELECT).eq("is_active", true)
          .or(orderableFilter).eq("category_id", categoryId).neq("id", productId).limit(limit)) as Row[]).map(toProduct);
      },
      async create(input) {
        const id = await saveProduct(null, input);
        return (await this.getById(id!))!;
      },
      async update(id, input) {
        return await saveProduct(id, input) ? this.getById(id) : null;
      },
      async remove(id, actor = "admin") {
        check(await db().rpc("archive_catalog_product", { p_id: id, p_by: actor }));
      },
    },
    customers: {
      async upcoming(page) {
        return check(await db().rpc("upcoming_customer_occasions", { p_page: page }));
      },
      async list(query = {}) {
        const page = query.page ?? 1;
        const perPage = query.perPage ?? 20;
        let q = db().from("customers").select("*", { count: "exact" }).order("total_spent", { ascending: false }).order("id");
        if (query.search) {
          const pattern = ilikeSearchPattern(query.search);
          q = q.or(`name.ilike.${pattern},phone.ilike.${pattern}`);
        }
        const from = (page - 1) * perPage;
        const result = await q.range(from, from + perPage - 1);
        const rows = check(result) as unknown as Row[];
        const total = result.count ?? rows.length;
        return { items: rows.map(toCustomer), total, page, perPage, pageCount: Math.max(1, Math.ceil(total / perPage)) };
      },
      async getById(id) {
        const data = check(await db().from("customers").select("*").eq("id", id).maybeSingle());
        return data ? toCustomer(data as Row) : null;
      },
      async getByPhone(phone) {
        const data = check(await db().from("customers").select("*").eq("phone", phone).maybeSingle());
        return data ? toCustomer(data as Row) : null;
      },
      async upsertByPhone(input) {
        const row: Row = { name: input.name, phone: input.phone };
        if (input.birthday !== undefined) row.birthday = input.birthday;
        if (input.anniversary !== undefined) row.anniversary = input.anniversary;
        const data = check(await db().from("customers").upsert(row, { onConflict: "phone" }).select("*").single());
        return toCustomer(data as Row);
      },
      async update(id, input) {
        const data = check(await db().from("customers").update(input).eq("id", id).select("*").maybeSingle());
        return data ? toCustomer(data as Row) : null;
      },
    },
    orders: {
      async salesSummary(days) {
        return check(await db().rpc("store_sales_summary", { p_days: days }));
      },
      async byCheckoutKey(key, legacyKey) {
        const data = check(await db().from("orders").select(ORDER_SELECT).in("checkout_key", legacyKey ? [key, legacyKey] : [key]).limit(1).maybeSingle());
        return data ? toOrder(data as Row) : null;
      },
      async placeCheckoutOrder(input, customer, couponId, key) {
        const result = await db().rpc("submit_checkout", {
          p_key: key ?? crypto.randomUUID(),
          p_order: input,
          p_customer_name: customer.name,
          p_customer_phone: customer.phone,
          p_birthday: customer.birthday ?? null,
          p_coupon_id: couponId,
        });
        if (result.error) {
          if (result.error.message.includes("PENDING_LIMIT")) throw new Error("PENDING_LIMIT");
          if (result.error.message.includes("ATTACHMENT_LIMIT")) throw new Error("ATTACHMENT_LIMIT");
          if (result.error.message.includes("ATTACHMENT_EXPIRED")) throw new Error("ATTACHMENT_EXPIRED");
          if (result.error.message.includes("CHECKOUT_CONFLICT")) return null;
          throw new Error(`Supabase: ${result.error.message}`);
        }
        return result.data ? this.getById(String(result.data)) : null;
      },
      async getById(id) {
        const data = check(await db().from("orders").select(ORDER_SELECT).eq("id", id).maybeSingle());
        return data ? toOrder(data as Row) : null;
      },
      async countPending(phone) {
        const result = await db().from("orders").select("id", { head: true, count: "exact" })
          .eq("customer_phone", phone).or("inventory_state.eq.held,status.eq.new");
        check(result);
        return result.count ?? 0;
      },
      async trackingSummary(orderNumber) {
        const row = check(await db().from("orders").select("id,order_number,status,fulfillment")
          .eq("order_number", orderNumber).maybeSingle());
        return row ? { id: row.id, orderNumber: row.order_number, status: row.status, fulfillment: row.fulfillment } : null;
      },
      async getByNumber(orderNumber) {
        const data = check(await db().from("orders").select(ORDER_SELECT).eq("order_number", orderNumber.trim().toUpperCase()).maybeSingle());
        return data ? toOrder(data as Row) : null;
      },
      async list(query = {}) {
        const page = query.page ?? 1;
        const perPage = query.perPage ?? 20;
        let q = db().from("orders").select(query.customerPhone ? ORDER_SELECT : "id,order_number,customer_name,customer_phone,total,fulfillment,status,created_at,inventory_state", { count: "exact" }).order("created_at", { ascending: false }).order("id", { ascending: false });
        if (query.status) q = q.eq("status", query.status);
        if (query.customerPhone) q = q.eq("customer_phone", query.customerPhone);
        const cutoff = orderArchiveCutoff();
        if (query.archive) {
          q = q.lt("created_at", cutoff).in("status", ["delivered", "cancelled"]);
        } else {
          q = q.or(`created_at.gte.${cutoff},status.not.in.(delivered,cancelled)`);
        }
        if (query.search) {
          const pattern = ilikeSearchPattern(query.search);
          q = q.or(`order_number.ilike.${pattern},customer_name.ilike.${pattern},customer_phone.ilike.${pattern}`);
        }
        const from = (page - 1) * perPage;
        const result = await q.range(from, from + perPage - 1);
        const rows = check(result) as unknown as Row[];
        const total = result.count ?? rows.length;
        return { items: rows.map(toOrder), total, page, perPage, pageCount: Math.max(1, Math.ceil(total / perPage)) };
      },
      async all(query = {}, batchWindow) {
        const pageSize = batchWindow?.size ?? 500;
        const rows: Row[] = [];
        for (let offset = batchWindow?.offset ?? 0; ; offset += pageSize) {
          let q = db().from("orders").select("id,order_number,created_at,customer_name,customer_phone,zone_name_ar,fulfillment,items,subtotal,delivery_fee,discount,total,payment_method,status")
            .order("created_at", { ascending: false }).order("id", { ascending: false })
            .range(offset, offset + pageSize - 1);
          if (query.status) q = q.eq("status", query.status);
          if (query.from) q = q.gte("created_at", query.from);
          if (query.to) q = q.lte("created_at", query.to);
          const batch = check(await q) as Row[];
          rows.push(...batch);
          if (batchWindow || batch.length < pageSize) break;
        }
        return rows.map(toOrder);
      },
      async recordPayment(id, actor) {
        return Boolean(check(await db().rpc("record_order_payment", { p_id: id, p_by: actor })));
      },
      async recordRefund(id, actor) {
        return Boolean(check(await db().rpc("record_order_refund", { p_id: id, p_by: actor })));
      },
      async recordReturn(id, actor) {
        return Boolean(check(await db().rpc("record_order_return", { p_id: id, p_by: actor })));
      },
      async confirmNewOrder(id) {
        const confirmed = check(await db().rpc("confirm_new_customer_order", { p_id: id }));
        return confirmed ? this.getById(id) : null;
      },
      async updateStatus(id, status, note = null, by = null, expected) {
        const result = await db().rpc(expected ? "advance_order_status" : "transition_order_status", {
          ...(expected ? { p_expected: expected } : {}),
          p_id: id,
          p_status: status as OrderStatus,
          p_note: note,
          p_by: by,
        });
        if (result.error) {
          throw new Error(`Supabase: ${result.error.message}`);
        }
        return result.data ? this.getById(String(result.data)) : null;
      },
    },
    settings: {
      async all() {
        return (check(await db().from("settings").select("*")) as Row[]).map((r) => ({ key: String(r.key), value: String(r.value) }));
      },
      async get(key) {
        const data = check(await db().from("settings").select("value").eq("key", key).maybeSingle()) as Row | null;
        return data ? String(data.value) : null;
      },
      async set(key, value) {
        check(await db().from("settings").upsert({ key, value }));
      },
    },
  };
}

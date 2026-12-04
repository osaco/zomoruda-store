/**
 * In-memory adapter used when Supabase is not configured.
 * State lives on globalThis so it survives hot reloads in development.
 * On serverless hosts it resets on cold start — fine for demos, not for production.
 */
import { upcomingDates } from "@/features/crm/lib/segments";
import { nextOrderStatuses } from "@/features/orders/lib/status-transitions";
import type { Customer, Id, Order, Product } from "@/types/db";
import { summarizeSales } from "@/features/reports/lib/analytics";
import { formatOrderNumber } from "@/lib/pricing";
import { isArchivedOrder } from "@/features/orders/lib/order-retention";
import { isPieceAvailable } from "@/features/home/lib/select-featured";
import {
  paginate,
  type CrudRepository,
  type ProductQuery,
  type Repositories,
} from "../repositories";
import {
  seedBanners,
  seedCategories,
  seedCoupons,
  seedOccasions,
  seedProducts,
  seedSettings,
  seedZones,
} from "./seed";
import { buildDemoOrders } from "./sample-orders";

type DemoState = {
  categories: typeof seedCategories;
  occasions: typeof seedOccasions;
  products: Product[];
  zones: typeof seedZones;
  coupons: typeof seedCoupons;
  banners: typeof seedBanners;
  settings: Map<string, string>;
  customers: Customer[];
  orders: Order[];
  checkoutIds?: Map<string, string>;
  sequence: number;
};

const clone = <T>(value: T): T => structuredClone(value);
const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
const now = () => new Date().toISOString();

function createState(): DemoState {
  const products = clone(seedProducts);
  const { customers, orders } = buildDemoOrders(products, seedZones);
  return {
    categories: clone(seedCategories),
    occasions: clone(seedOccasions),
    products,
    zones: clone(seedZones),
    coupons: clone(seedCoupons),
    banners: clone(seedBanners),
    settings: new Map(seedSettings.map((s) => [s.key, s.value])),
    customers,
    orders,
    sequence: 1000 + orders.length,
  };
}

const globalForDemo = globalThis as unknown as { __zomorudaDemo?: DemoState };
function state(): DemoState {
  globalForDemo.__zomorudaDemo ??= createState();
  return globalForDemo.__zomorudaDemo;
}

function crud<T extends { id: Id; sortOrder?: number; isActive?: boolean }>(
  key: "categories" | "occasions" | "zones" | "banners" | "coupons",
  prefix: string,
): CrudRepository<T> {
  const items = () => state()[key] as unknown as T[];
  return {
    async list(options) {
      const list = items().filter((i) => options?.includeInactive || i.isActive !== false);
      return clone(
        list.every((i) => typeof i.sortOrder === "number")
          ? [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
          : list,
      );
    },
    async getById(id) {
      return clone(items().find((i) => i.id === id) ?? null);
    },
    async create(input) {
      const created = { ...input, id: newId(prefix) } as T;
      items().push(created);
      return clone(created);
    },
    async update(id, input) {
      const item = items().find((i) => i.id === id);
      if (!item) return null;
      Object.assign(item, input);
      return clone(item);
    },
    async remove(id) {
      const list = items();
      const index = list.findIndex((i) => i.id === id);
      if (index >= 0) list.splice(index, 1);
    },
  };
}

function matchesQuery(product: Product, query: ProductQuery): boolean {
  const s = state();
  if (!query.includeInactive && !product.isActive) return false;
  if (query.orderableOnly && !isPieceAvailable(product)) return false;
  if (query.categorySlug) {
    const category = s.categories.find((c) => c.slug === query.categorySlug);
    if (!category || product.categoryId !== category.id) return false;
  }
  if (query.occasionSlug) {
    const occasion = s.occasions.find((o) => o.slug === query.occasionSlug);
    if (!occasion || !product.occasionIds.includes(occasion.id)) return false;
  }
  if (query.search) {
    const term = query.search.trim().toLowerCase();
    const haystack = `${product.nameAr} ${product.descriptionAr} ${product.slug}`.toLowerCase();
    if (!haystack.includes(term)) return false;
  }
  if (query.featured && !product.isFeatured) return false;
  if (query.isNew && !product.isNew) return false;
  if (query.onSale && !(product.compareAtPrice && product.compareAtPrice > product.price)) return false;
  if (query.availability && product.availability !== query.availability) return false;
  if (query.giftBoxesOnly && !product.isGiftBox) return false;
  if (query.giftBoxEligible && !product.allowInGiftBox) return false;
  if (query.minPrice !== undefined && product.price < query.minPrice) return false;
  if (query.maxPrice !== undefined && product.price > query.maxPrice) return false;
  return true;
}

function sortProducts(list: Product[], sort: ProductQuery["sort"] = "newest") {
  const sorted = [...list];
  switch (sort) {
    case "price_asc":
      return sorted.sort((a, b) => a.price - b.price);
    case "price_desc":
      return sorted.sort((a, b) => b.price - a.price);
    case "best_selling":
      return sorted.sort((a, b) => b.soldCount - a.soldCount);
    default:
      return sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

export function createDemoRepositories(): Repositories {
  return {
    mode: "demo",
    categories: {
      ...crud("categories", "cat"),
      async getBySlug(slug) {
        return clone(state().categories.find((c) => c.slug === slug) ?? null);
      },
    },
    occasions: {
      ...crud("occasions", "occ"),
      async getBySlug(slug) {
        return clone(state().occasions.find((o) => o.slug === slug) ?? null);
      },
    },
    zones: crud("zones", "zone"),
    banners: crud("banners", "ban"),
    coupons: {
      ...crud("coupons", "cpn"),
      async remove(id) {
        const coupon = state().coupons.find(item => item.id === id);
        if (coupon) coupon.isActive = false;
      },
      async getByCode(code) {
        const normalized = code.trim().toUpperCase();
        return clone(state().coupons.find((c) => c.code.toUpperCase() === normalized) ?? null);
      },
    },
    products: {
      async occasionShowcases() {
        return Object.fromEntries(state().occasions.filter(o => o.isActive).map(o => [
          o.id, clone(sortProducts(state().products.filter(p => p.isActive && isPieceAvailable(p) && p.occasionIds.includes(o.id)), "best_selling").slice(0, 4)),
        ]));
      },
      async list(query = {}) {
        const filtered = state().products.filter((p) => matchesQuery(p, query));
        return clone(paginate(sortProducts(filtered, query.sort), query.page, query.perPage));
      },
      async getById(id) {
        return clone(state().products.find((p) => p.id === id) ?? null);
      },
      async getBySlug(slug) {
        return clone(state().products.find((p) => p.slug === slug) ?? null);
      },
      async getManyByIds(ids) {
        return clone(state().products.filter((p) => ids.includes(p.id)));
      },
      async featured(limit = 8) {
        return clone(sortProducts(state().products.filter((p) => p.isActive && p.isFeatured && isPieceAvailable(p)), "best_selling").slice(0, limit));
      },
      async newest(limit = 8) {
        return clone(sortProducts(state().products.filter((p) => p.isActive && isPieceAvailable(p)), "newest").slice(0, limit));
      },
      async related(productId, limit = 4) {
        const product = state().products.find((p) => p.id === productId);
        if (!product) return [];
        const candidates = state().products.filter(p => p.isActive && p.id !== productId && isPieceAvailable(p));
        return clone(
          candidates.filter(p => p.categoryId === product.categoryId)
            .concat(candidates.filter(p => p.categoryId !== product.categoryId))
            .slice(0, limit),
        );
      },
      async create(input) {
        const id = newId("prd");
        const product: Product = {
          ...input,
          id,
          soldCount: 0,
          createdAt: now(),
          images: input.images.map((image, i) => ({ id: `${id}-img-${i}`, productId: id, url: image.url, altAr: image.altAr, sortOrder: i, isPrimary: i === 0 })),
          options: input.options.map((o, i) => ({ ...o, id: `${id}-opt-${i}`, productId: id, sortOrder: i })),
        };
        state().products.push(product);
        return clone(product);
      },
      async update(id, input) {
        const product = state().products.find((p) => p.id === id);
        if (!product) return null;
        if (input.expectedStockVersion !== undefined && input.expectedStockVersion !== (product.stockVersion ?? 0)) {
          throw new Error("STALE_INVENTORY");
        }
        if (input.stockQty < (product.reservedStock ?? 0)) throw new Error("RESERVED_STOCK");
        Object.assign(product, {
          ...input,
          physicalStock: input.stockQty, stockQty: input.stockQty - (product.reservedStock ?? 0),
          stockVersion: (product.stockVersion ?? 0)+1,
          images: input.images.map((image, i) => ({ id: `${id}-img-${i}`, productId: id, url: image.url, altAr: image.altAr, sortOrder: i, isPrimary: i === 0 })),
          options: input.options.map((o, i) => ({ ...o, id: `${id}-opt-${i}`, productId: id, sortOrder: i })),
        });
        return clone(product);
      },
      async remove(id) {
        const product = state().products.find(item => item.id === id);
        if (product) product.isActive = false;
      },
      async lowStock() {
        return clone(state().products.filter(item => item.isActive && item.availability === "in_stock" && item.stockQty <= 5)
          .sort((a,b) => a.stockQty-b.stockQty).slice(0,10));
      },
    },
    customers: {
      async upcoming(page) { return paginate(upcomingDates(state().customers),page,12); },
      async list(query = {}) {
        const term = query.search?.trim();
        const list = state()
          .customers.filter((c) => !term || c.name.includes(term) || c.phone.includes(term))
          .sort((a, b) => b.totalSpent - a.totalSpent);
        return clone(paginate(list, query.page, query.perPage ?? 20));
      },
      async getById(id) {
        return clone(state().customers.find((c) => c.id === id) ?? null);
      },
      async getByPhone(phone) {
        return clone(state().customers.find((c) => c.phone === phone) ?? null);
      },
      async upsertByPhone(input) {
        const s = state();
        let customer = s.customers.find((c) => c.phone === input.phone);
        if (customer) {
          customer.name = input.name || customer.name;
          if (input.birthday !== undefined) customer.birthday = input.birthday;
          if (input.anniversary !== undefined) customer.anniversary = input.anniversary;
        } else {
          customer = {
            id: newId("cus"),
            name: input.name,
            phone: input.phone,
            birthday: input.birthday ?? null,
            anniversary: input.anniversary ?? null,
            notes: input.notes ?? null,
            ordersCount: 0,
            totalSpent: 0,
            createdAt: now(),
          };
          s.customers.push(customer);
        }
        return clone(customer);
      },
      async update(id, input) {
        const customer = state().customers.find((c) => c.id === id);
        if (!customer) return null;
        Object.assign(customer, input);
        return clone(customer);
      },
    },
    orders: {
      async salesSummary(days) {
        return summarizeSales(state().orders, days);
      },
      async byCheckoutKey(key, legacyKey) {
        const s = state();
        const id = s.checkoutIds?.get(key) ?? (legacyKey ? s.checkoutIds?.get(legacyKey) : undefined);
        const order = s.orders.find(o => o.id === id);
        return order ? clone(order) : null;
      },
      async placeCheckoutOrder(input, customerInput, couponId, key) {
        const s = state();
        s.checkoutIds ??= new Map();
        const previous = key && s.orders.find(order => order.id === s.checkoutIds!.get(key));
        if (previous) return clone(previous);
        if (s.orders.filter(o => o.customerPhone === customerInput.phone && (o.inventoryState === "held" || o.status === "new")).length >= 2) return null;
        const quantities = new Map<string, number>();
        for (const item of input.items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);

        for (const [productId, quantity] of quantities) {
          const product = s.products.find((p) => p.id === productId);
          if (!product || !product.isActive || product.availability === "out_of_stock") return null;
          if (product.availability === "in_stock" && product.stockQty < quantity) return null;
        }

        const coupon = couponId ? s.coupons.find((c) => c.id === couponId) : null;
        const current = new Date();
        if (couponId && (
          !coupon || !coupon.isActive ||
          (coupon.startsAt !== null && new Date(coupon.startsAt) > current) ||
          (coupon.endsAt !== null && new Date(coupon.endsAt) < current) ||
          (coupon.usageLimit !== null && coupon.usedCount + (coupon.reservedCount ?? 0) >= coupon.usageLimit)
        )) return null;

        let customer = s.customers.find((c) => c.phone === customerInput.phone);
        if (customer) {
          customer.name = customer.name || customerInput.name;
          if (customerInput.birthday !== undefined) customer.birthday = customerInput.birthday;
        } else {
          customer = {
            id: newId("cus"), name: customerInput.name, phone: customerInput.phone,
            birthday: customerInput.birthday ?? null, anniversary: customerInput.anniversary ?? null,
            notes: customerInput.notes ?? null, ordersCount: 0, totalSpent: 0, createdAt: now(),
          };
          s.customers.push(customer);
        }

        for (const [productId, quantity] of quantities) {
          const product = s.products.find((p) => p.id === productId)!;
          if (product.availability === "in_stock") {
            product.physicalStock ??= product.stockQty;
            product.reservedStock = (product.reservedStock ?? 0) + quantity;
            product.stockQty -= quantity;
          }
        }
        if (coupon) coupon.reservedCount = (coupon.reservedCount ?? 0) + 1;

        s.sequence += 1;
        const id = newId("ord");
        const createdAt = now();
        const order: Order = {
          ...input, customerId: customer.id, id, orderNumber: formatOrderNumber(s.sequence), status: "new", inventoryState: "held", createdAt,
          statusHistory: [{ id: newId("hist"), orderId: id, status: "new", note: "تم استلام الطلب", createdBy: null, createdAt }],
        };
        s.orders.unshift(order);
        if (key) s.checkoutIds.set(key, order.id);
        return clone(order);
      },
      async getById(id) {
        return clone(state().orders.find((o) => o.id === id) ?? null);
      },
      async countPending(phone) {
        return state().orders.filter(o => o.customerPhone === phone && (o.inventoryState === "held" || o.status === "new")).length;
      },
      async trackingSummary(orderNumber) { return this.getByNumber(orderNumber); },
      async getByNumber(orderNumber) {
        const normalized = orderNumber.trim().toUpperCase();
        return clone(state().orders.find((o) => o.orderNumber === normalized) ?? null);
      },
      async list(query = {}) {
        const term = query.search?.trim().toUpperCase();
        const list = state().orders.filter(
          (o) =>
            (!query.status || o.status === query.status) &&
            (!query.customerPhone || o.customerPhone === query.customerPhone) &&
            (query.archive ? isArchivedOrder(o) : !isArchivedOrder(o)) &&
            (!term || o.orderNumber.includes(term) || o.customerName.toUpperCase().includes(term) || o.customerPhone.includes(term)),
        );
        return clone(paginate(list, query.page, query.perPage ?? 20));
      },
      async all(query = {}, batch) {
        const records = state().orders.filter(
            (o) => (!query.from || o.createdAt >= query.from) && (!query.to || o.createdAt <= query.to) &&
                (!query.status || o.status === query.status),
        );
        return clone(batch ? records.slice(batch.offset, batch.offset + batch.size) : records);
      },
      async confirmNewOrder(id) {
        const order = state().orders.find(item => item.id === id);
        if (!order) return null;
        return order.status === "new"
          ? this.updateStatus(id, "confirmed", "أكّده صاحب الطلب", "customer")
          : clone(order);
      },
      async recordPayment(id) {
        const order = state().orders.find(o => o.id === id);
        if (!order || order.status === "cancelled" || order.paymentMethod !== "bank_transfer") return false;
        if (!order.collectedAt) {
          order.collectedAt = now();
          const customer = state().customers.find(c => c.id === order.customerId);
          if (customer && order.status === "delivered") customer.totalSpent += order.total;
        }
        return true;
      },
      async recordRefund(id) {
        const order = state().orders.find(o => o.id === id);
        if (!order?.collectedAt) return false;
        if (order.refundedAt) return true;
        order.refundedAt = now();
        const customer = state().customers.find(c => c.id === order.customerId);
        if (customer && order.status === "delivered") customer.totalSpent = Math.max(0,customer.totalSpent-order.total);
        return true;
      },
      async recordReturn(id) {
        const order = state().orders.find(o => o.id === id);
        if (order?.status !== "delivered") return false;
        if (order.returnedAt) return true;
        for (const item of order.items) {
          const product = state().products.find(p => p.id === item.productId);
          if (!product || product.availability === "made_to_order") continue;
          product.physicalStock = (product.physicalStock ?? product.stockQty) + item.quantity;
          product.stockQty += item.quantity;
          product.stockVersion = (product.stockVersion ?? 0)+1;
        }
        order.returnedAt = now();
        return true;
      },
      async updateStatus(id, status, note = null, by = null, expected) {
        const s = state();
        const order = s.orders.find(o => o.id === id);
        if (!order || (expected && order.status !== expected)) return null;
        if (order.status !== status && !nextOrderStatuses(order).includes(status)) throw new Error("ORDER_INVALID_TRANSITION");
        const prior = order.inventoryState ?? "legacy";
        const target = status === "cancelled" ? "released"
          : prior === "approved" || (prior === "legacy" && order.status !== "cancelled") ? prior
          : status !== "new" && by !== "customer" ? "approved" : "held";
        if (order.status === status && prior === target) return clone(order);
        const quantities = new Map<string, number>();
        for (const item of order.items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
        const coupon = s.coupons.find(c => c.code === order.couponCode);
        if (order.status === "cancelled" && status !== "cancelled") {
          if (coupon && (!coupon.isActive || (coupon.usageLimit !== null &&
            coupon.usedCount+(coupon.reservedCount ?? 0)>=coupon.usageLimit))) return null;
          for (const [productId, quantity] of quantities) {
            const product = s.products.find(p => p.id === productId);
            if (!product?.isActive || product.availability === "out_of_stock" ||
                (product.availability === "in_stock" && product.stockQty < quantity)) return null;
          }
        }
        const done = status === "delivered";
        const wasDone = order.status === "delivered";
        for (const [productId, quantity] of quantities) {
          const product = s.products.find(p => p.id === productId);
          if (!product) continue;
          if (product.availability !== "made_to_order") {
            const reservedBefore = product.reservedStock ?? 0;
            const physicalBefore = product.physicalStock ?? product.stockQty + reservedBefore;
            const oldReservation = prior === "held" ? quantity : 0;
            const newReservation = target === "held" ? quantity : 0;
            const restore = (prior === "approved" || prior === "legacy") && order.status !== "cancelled" && target === "released";
            const debit = target === "approved" && prior !== "approved";
            product.reservedStock = reservedBefore - oldReservation + newReservation;
            product.physicalStock = physicalBefore + (restore ? quantity : 0) - (debit ? quantity : 0);
            product.stockQty = product.physicalStock - product.reservedStock;
            if (product.physicalStock !== physicalBefore) product.stockVersion = (product.stockVersion ?? 0)+1;
          }
          product.soldCount = Math.max(0,product.soldCount + (Number(done)-Number(wasDone))*quantity);
        }
        if (coupon) {
          const open = status !== "cancelled" && !done;
          const wasOpen = order.status !== "cancelled" && !wasDone;
          coupon.usedCount += Number(done)-Number(wasDone);
          coupon.reservedCount = Math.max(0,(coupon.reservedCount ?? 0)+Number(open)-Number(wasOpen));
        }
        const collected = order.collectedAt ?? (done && order.paymentMethod === "cash_on_delivery" ? now() : null);
        const customer = s.customers.find(c => c.id === order.customerId);
        if (customer) {
          customer.ordersCount += Number(done)-Number(wasDone);
          customer.totalSpent += (done && collected ? order.total : 0) - (wasDone && order.collectedAt ? order.total : 0);
        }
        if (order.status !== status) order.statusHistory.push({ id: newId("hist"), orderId: id, status, note, createdBy: by, createdAt: now() });
        order.status = status;
        order.inventoryState = target;
        order.completedAt = done ? order.completedAt ?? now() : null;
        order.collectedAt = collected;
        return clone(order);
      },
    },
    settings: {
      async all() {
        return [...state().settings.entries()].map(([key, value]) => ({ key, value }));
      },
      async get(key) {
        return state().settings.get(key) ?? null;
      },
      async set(key, value) {
        state().settings.set(key, value);
      },
    },
  };
}


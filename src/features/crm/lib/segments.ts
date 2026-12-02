import type { Customer } from "@/types/db";

export const VIP_THRESHOLD = 300;

export type Segment = "vip" | "loyal" | "new";
export const SEGMENT_LABELS_AR: Record<Segment, string> = { vip: "مميزة VIP", loyal: "دائمة", new: "جديدة" };

export function segmentOf(c: Pick<Customer, "ordersCount" | "totalSpent">): Segment {
  if (c.totalSpent >= VIP_THRESHOLD) return "vip";
  if (c.ordersCount >= 2) return "loyal";
  return "new";
}

const storeDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Gaza", year: "numeric", month: "2-digit", day: "2-digit" });

/** February 29 is observed on February 28 in non-leap years. */
export function daysUntil(date: string, now = new Date()): number {
  const [, month, day] = date.split("-").map(Number);
  const [year, currentMonth, currentDay] = storeDay.format(now).split("-").map(Number);
  const today = Date.UTC(year, currentMonth - 1, currentDay);
  const occurrence = (y: number) => Date.UTC(y, month - 1, Math.min(day, new Date(Date.UTC(y,month,0)).getUTCDate()));
  const thisYear = occurrence(year);
  return ((thisYear < today ? occurrence(year + 1) : thisYear) - today) / 86_400_000;
}

export type UpcomingDate = { customer: Pick<Customer,"id" | "name" | "phone">; kind: "birthday" | "anniversary"; inDays: number };

/** Birthdays/anniversaries in the next `withinDays` days — for gift reminders on WhatsApp. */
export function upcomingDates(customers: Customer[], withinDays = 30, now = new Date()): UpcomingDate[] {
  const out: UpcomingDate[] = [];
  for (const { id, name, phone, birthday, anniversary } of customers) {
    const customer = { id,name,phone };
    if (birthday) {
      const inDays = daysUntil(birthday, now);
      if (inDays <= withinDays) out.push({ customer, kind: "birthday", inDays });
    }
    if (anniversary) {
      const inDays = daysUntil(anniversary, now);
      if (inDays <= withinDays) out.push({ customer, kind: "anniversary", inDays });
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.customer.id.localeCompare(b.customer.id) || a.kind.localeCompare(b.kind));
}

import type { Order } from "@/types/db";
import type { OrderStatus } from "@/types/enums";

const transitions: Record<OrderStatus, readonly OrderStatus[]> = {
  new: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered", "cancelled"],
  delivered: [],
  cancelled: ["new"],
};

export function nextOrderStatuses(order: Pick<Order,"status" | "collectedAt" | "refundedAt" | "inventoryState">) {
  if (order.status === "cancelled" && order.inventoryState === "legacy") return [];
  return transitions[order.status].filter(status =>
    !(order.collectedAt && ((status === "cancelled" && !order.refundedAt) || order.status === "cancelled")));
}

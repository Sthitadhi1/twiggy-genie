export const ORDER_STATUSES = [
  "PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type Timetable = {
  placedAt: Date;
  acceptedAt: Date;
  preparingAt: Date;
  outForDeliveryAt: Date;
  deliveredAt: Date;
};

const ACCEPT_SECONDS = 20;
const CANCEL_WINDOW_SECONDS = 60; // preparation starts here, which also ends the cancellation window
const DEFAULT_SPEED = 20; // simulated minutes run this many times faster than real ones

export function buildTimetable(
  placedAt: Date,
  prepMinutes: number,
  travelMins: number,
  speed = Number(process.env.SIM_SPEED) || DEFAULT_SPEED,
): Timetable {
  const after = (seconds: number) => new Date(placedAt.getTime() + seconds * 1000);
  const prepDone = CANCEL_WINDOW_SECONDS + (prepMinutes * 60) / speed;
  return {
    placedAt,
    acceptedAt: after(ACCEPT_SECONDS),
    preparingAt: after(CANCEL_WINDOW_SECONDS),
    outForDeliveryAt: after(prepDone),
    deliveredAt: after(prepDone + (travelMins * 60) / speed),
  };
}

export function statusAt(o: Timetable & { cancelledAt: Date | null }, now: Date): OrderStatus {
  if (o.cancelledAt) return "CANCELLED";
  if (now >= o.deliveredAt) return "DELIVERED";
  if (now >= o.outForDeliveryAt) return "OUT_FOR_DELIVERY";
  if (now >= o.preparingAt) return "PREPARING";
  if (now >= o.acceptedAt) return "ACCEPTED";
  return "PLACED";
}

export const isFinal = (s: OrderStatus) => s === "DELIVERED" || s === "CANCELLED";
export const isCancellable = (s: OrderStatus) => s === "PLACED" || s === "ACCEPTED";

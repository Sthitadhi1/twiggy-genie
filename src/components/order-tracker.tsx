"use client";
import { useEffect, useState } from "react";
import type { OrderView } from "@/lib/commerce";
import { api, messageOf, rupees } from "./api";
import { STATUS_LABELS } from "./trace";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const isFinal = (status: string) => status === "DELIVERED" || status === "CANCELLED";

/** Lives inside the chat and moves by itself: the server pushes each status over SSE. */
export function OrderTracker({ initial, onChange }: { initial: OrderView; onChange?: (o: OrderView) => void }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const done = isFinal(order.status);

  useEffect(() => {
    if (done) return;
    const events = new EventSource(`/api/orders/${order.order_id}/events`);
    events.onmessage = (e) => {
      const next = JSON.parse(e.data) as OrderView;
      setOrder((old) => {
        if (old.status !== next.status) onChange?.(next);
        return next;
      });
      if (isFinal(next.status)) events.close();
    };
    return () => events.close();
    // onChange is only a notification, so a new function shouldn't reopen the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.order_id, done]);

  const at = STEPS.indexOf(order.status);
  return (
    <section className="tracker" aria-label="Order status">
      <p className="tracker-now" aria-live="polite">{STATUS_LABELS[order.status]}</p>
      <p>{order.restaurant.name}, {rupees(order.total)}</p>
      {order.status !== "CANCELLED" && (
        <ol>{STEPS.map((s, i) => <li key={s} className={i <= at ? "done" : ""} aria-current={i === at ? "step" : undefined}>{STATUS_LABELS[s]}</li>)}</ol>
      )}
      {order.can_cancel && (
        <button className="link" onClick={() => api<OrderView>(`/api/orders/${order.order_id}/cancel`, "POST").then(setOrder, (e) => setError(messageOf(e)))}>
          Cancel order
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

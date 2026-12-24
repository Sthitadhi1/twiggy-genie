"use client";
import { useEffect, useState, type CSSProperties } from "react";
import type { OrderView } from "@/lib/commerce";
import { api, messageOf, rupees } from "./api";
import { STATUS_LABELS } from "./trace";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const STEP_NAMES = ["Placed", "Accepted", "Cooking", "On the way", "Delivered"];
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
      <h2 aria-live="polite">{STATUS_LABELS[order.status]}</h2>
      <p>{order.restaurant.name}, {rupees(order.total)}</p>
      {order.status !== "CANCELLED" && (
        <>
          <div className="road" style={{ "--ride": at / (STEPS.length - 1) } as CSSProperties}><Scooter /><Home /></div>
          <ol>{STEPS.map((s, i) => <li key={s} className={i <= at ? "done" : ""} aria-current={i === at ? "step" : undefined}>{STEP_NAMES[i]}</li>)}</ol>
        </>
      )}
      {order.can_cancel && (
        <button className="plain" onClick={() => api<OrderView>(`/api/orders/${order.order_id}/cancel`, "POST").then(setOrder, (e) => setError(messageOf(e)))}>
          Cancel order
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

const Scooter = () => (
  <svg className="scooter" viewBox="0 0 64 48" aria-hidden>
    <rect x="3" y="6" width="22" height="19" rx="3" fill="#ffb31a" /><path d="M7 15.5h14" stroke="#2b0a1e" strokeWidth="2.5" />
    <path d="M5 34c0-7 5-9 12-9h13l5 7h7L38 12h8" fill="none" stroke="#c90f62" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="14" cy="38" r="7.5" fill="#2b0a1e" /><circle cx="14" cy="38" r="3" fill="#edf1f4" />
    <circle cx="49" cy="38" r="7.5" fill="#2b0a1e" /><circle cx="49" cy="38" r="3" fill="#edf1f4" /><path d="M42 14l7 24" stroke="#c90f62" strokeWidth="5" strokeLinecap="round" />
  </svg>
);
const Home = () => <svg className="home" viewBox="0 0 40 40" aria-hidden><path d="M20 4 3 19h5v17h24V19h5Z" fill="#0f6b3f" /><path d="M16 36V24h8v12Z" fill="#ffb31a" /></svg>;

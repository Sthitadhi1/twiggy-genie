"use client";
import { useState } from "react";
import type { CartView } from "@/lib/commerce";
import type { GenieMessage } from "@/lib/genie/agent";
import { api, ApiError, messageOf, rupees } from "./api";
import { DishArt } from "./dish-art";
import { FoodMark, Spice } from "./food";

type FoundDish = { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; eta_minutes: number; restaurant: string };

/** The dishes behind an answer: the last search in it that found anything, one per restaurant first. */
export function foundDishes(message: GenieMessage): FoundDish[] {
  const searches = message.parts.flatMap((p) =>
    p.type === "dynamic-tool" && p.toolName === "search_restaurants" && p.state === "output-available"
      ? [p.output as { restaurants?: { name: string; matching_dishes: Omit<FoundDish, "restaurant">[] }[] }]
      : []);
  const places = searches.findLast((s) => s.restaurants?.length)?.restaurants ?? [];
  const byRank = [0, 1].flatMap((rank) => places.flatMap((r) => {
    const dish = r.matching_dishes[rank];
    return dish ? [{ ...dish, restaurant: r.name }] : [];
  }));
  return byRank.slice(0, 6);
}

export function DishStrip({ dishes, onCart }: { dishes: FoundDish[]; onCart: (c: CartView) => void }) {
  const [added, setAdded] = useState<string[]>([]);
  const [swap, setSwap] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function add(d: FoundDish) {
    try {
      onCart(await api<CartView>("/api/cart", "POST", { dish_id: d.dish_id, ...(swap === d.dish_id && { replace_cart: true }) }));
      setAdded(swap === d.dish_id ? [d.dish_id] : [...added, d.dish_id]);
      setSwap(null);
      setError("");
    } catch (e) {
      // One order is one restaurant. Ask on the button itself before dropping what's there.
      if (e instanceof ApiError && e.code === "DIFFERENT_RESTAURANT") return setSwap(d.dish_id);
      setError(messageOf(e));
    }
  }
  return (
    <>
      <ul className="strip">
        {dishes.map((d) => (
          <li key={d.dish_id}>
            <DishArt name={d.name} />
            <p><FoodMark type={d.veg_type} /> <b>{d.name}</b></p>
            <p className="sub">{d.restaurant}</p>
            <p className="sub">{rupees(d.price)} in {d.eta_minutes} min <Spice level={d.spice_level} /></p>
            <button onClick={() => void add(d)}>{swap === d.dish_id ? "Replace cart?" : added.includes(d.dish_id) ? "Add another" : "Add"}</button>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

type BillData = Extract<GenieMessage["parts"][number], { type: "data-preview" }>["data"];

export function Bill({ bill, active, onConfirm }: { bill: BillData; active: boolean; onConfirm: () => void }) {
  return (
    <section className="bill" aria-label="Order preview">
      <h2>{bill.restaurant?.name}</h2>
      <ul>
        {bill.items.map((i) => (
          <li key={i.dish_id}>
            <DishArt name={i.name} />
            <div><p><FoodMark type={i.veg_type} /> <b>{i.name}</b></p><p className="sub">{i.quantity} × {rupees(i.unit_price)} <Spice level={i.spice_level} /></p></div>
            <span>{rupees(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <p className="bill-total"><span>Total</span><strong>{rupees(bill.total)}</strong></p>
      <p>At your door in about {bill.eta_minutes} minutes.</p>
      <p className="sub">{bill.delivery_address}</p>
      {bill.warnings.map((w) => <p key={w} className="warning">{plain(w)}</p>)}
      {active && <button className="primary" onClick={onConfirm}>{bill.second ? `Yes, order for ${rupees(bill.total)}` : "Yes, place the order"}</button>}
    </section>
  );
}

/** Tool warnings speak to an assistant about "the user". On screen they speak to the person. */
export const plain = (w: string) => w.replace("the user's", "your").replace("the user must", "you'll be asked to").replace("the user should", "you should");

"use client";
import { useEffect, useState } from "react";
import type { CartView } from "@/lib/commerce";
import { api, messageOf, rupees } from "./api";
import { plain } from "./cards";
import { Thali } from "./dish-art";
import { FoodMark, Spice } from "./food";
import { allergenLabel } from "./profile-fields";

export function CartPanel({ cart, onCart, onBill }: { cart: CartView; onCart: (c: CartView) => void; onBill: () => void }) {
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const change = (work: Promise<CartView>) => work.then((c) => { onCart(c); setError(""); }, (e) => setError(messageOf(e)));
  // While a group link is out, friends change this cart from their own phones.
  useEffect(() => {
    if (!link) return;
    const timer = setInterval(() => { if (!document.hidden) void api<CartView>("/api/cart").then(onCart, () => {}); }, 4000);
    return () => clearInterval(timer);
  }, [link, onCart]);

  async function share() {
    try {
      const { path } = await api<{ path: string }>("/api/group", "POST");
      const url = window.location.origin + path;
      setLink(url);
      setCopied(await navigator.clipboard.writeText(url).then(() => true, () => false));
    } catch (e) {
      setError(messageOf(e));
    }
  }
  const set = (dish_id: string, quantity: number) => change(api<CartView>("/api/cart", "POST", { dish_id, quantity, mode: "set" }));

  return (
    <aside className={open ? "cart open" : "cart"} aria-label="Cart">
      <button className="cart-handle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{count ? `${count} on your thali` : "Khaali thali"}</span>{count > 0 && <b>{rupees(cart.total)}</b>}
      </button>
      <div className="cart-body">
        <Thali dishes={cart.items.map((i) => ({ id: i.dish_id, name: i.name, quantity: i.quantity }))}
          label={count ? `Your cart: ${cart.items.map((i) => `${i.quantity} ${i.name}`).join(", ")}` : "An empty steel plate"} />
        {!count ? (
          <div className="cart-empty"><h2>Khaali thali!</h2><p>Ask for something and watch it land here.</p></div>
        ) : (
          <>
            <h2>{cart.restaurant?.name}</h2>
            <ul>
              {cart.items.map((i) => (
                <li key={i.dish_id}>
                  <FoodMark type={i.veg_type} />
                  <div><p>{i.name}</p><p className="sub">{rupees(i.unit_price)} <Spice level={i.spice_level} />{i.added_by.length > 0 && ` from ${i.added_by.join(", ")}`}</p></div>
                  <div className="stepper">
                    <button aria-label={`One less ${i.name}`} onClick={() => set(i.dish_id, i.quantity - 1)}>−</button>
                    <span>{i.quantity}</span>
                    <button aria-label={`One more ${i.name}`} onClick={() => set(i.dish_id, i.quantity + 1)}>+</button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="cart-total"><span>Total</span><strong>{rupees(cart.total)}</strong></p>
            {cart.warnings.map((w) => <p key={w} className="warning">{plain(w)}</p>)}
            <button className="get-bill" onClick={() => { setOpen(false); onBill(); }}>Show me the bill</button>
            <div className="cart-more">
              <button className="plain" onClick={() => void share()}>{link ? "Make a new link" : "Order with friends"}</button>
              <button className="plain" onClick={() => change(api<CartView>("/api/cart", "DELETE"))}>Empty cart</button>
            </div>
            {link && (
              <div className="share">
                <p>{copied ? "Link copied." : "Send this link."} Friends can add dishes from {cart.restaurant?.name} for the next 6 hours. Only you can order.</p>
                <input readOnly autoFocus key={link} aria-label="Group order link" value={link} onFocus={(e) => e.target.select()} />
              </div>
            )}
          </>
        )}
        {(cart.limits.avoid_allergens.length > 0 || cart.limits.max_total) && (
          <p className="limits">
            {cart.limits.avoid_allergens.length > 0 && `Never includes ${cart.limits.avoid_allergens.map(allergenLabel).join(", ")}. `}
            {cart.limits.max_total && `This order stays under ${rupees(cart.limits.max_total)}.`}
          </p>
        )}
        {error && <p className="warning" role="alert">{error}</p>}
      </div>
    </aside>
  );
}

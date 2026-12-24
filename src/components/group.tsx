"use client";
import { useEffect, useState } from "react";
import type { GroupView } from "@/lib/group";
import { api, messageOf, rupees } from "./api";
import { DishArt, Thali } from "./dish-art";
import { FoodMark, Spice } from "./food";
import { allergenLabel } from "./profile-fields";

const REFRESH_MS = 5000;

/** What a friend sees after opening a shared link. No account, one job: put your dish on the plate. */
export function Group({ token }: { token: string }) {
  const [group, setGroup] = useState<GroupView | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState({ text: "", bad: false });
  const url = `/api/group/${encodeURIComponent(token)}`;

  useEffect(() => {
    const load = () => api<GroupView>(url).then(setGroup, (e) => setNote({ text: messageOf(e), bad: true }));
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [url]);

  async function add(dish: GroupView["dishes"][number]) {
    if (!name.trim()) {
      setNote({ text: "Write your name first, so everyone knows whose dish it is.", bad: true });
      document.getElementById("friend-name")?.focus();
      return;
    }
    try {
      setGroup(await api<GroupView>(url, "POST", { name, dish_id: dish.dish_id }));
      setNote({ text: `${dish.name} is on the thali.`, bad: false });
    } catch (e) {
      setNote({ text: messageOf(e), bad: true });
    }
  }

  return (
    <div className="group">
      <header>
        <p className="brand"><span>Twiggy</span> Genie</p>
        <h1>{group ? `${group.host} is ordering` : "Group order"}</h1>
        {group?.restaurant && <p>From {group.restaurant.name}. Add what you want, and {group.host} places the order.</p>}
        <label>Your name<input id="friend-name" value={name} maxLength={24} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></label>
        <p className="group-note" role="status" data-bad={note.bad}>{note.text}</p>
      </header>
      {group && (
        <main>
          <section className="group-plate">
            <Thali dishes={group.items.map((i) => ({ id: i.dish_id, name: i.name, quantity: i.quantity }))} label="What's on the plate so far" />
            <ul>{group.items.map((i) => <li key={i.dish_id}><b>{i.quantity} × {i.name}</b> {i.added_by.length > 0 && `from ${i.added_by.join(", ")}`}</li>)}</ul>
          </section>
          <section>
            {group.restaurant ? <p>Dishes that don&apos;t suit {group.host} are left out. Check the allergens for yourself too.</p> : <p>{group.host}&apos;s cart is empty right now. This page updates by itself.</p>}
            <ul className="group-menu">
              {group.dishes.map((d) => (
                <li key={d.dish_id}>
                  <DishArt name={d.name} />
                  <div>
                    <p><FoodMark type={d.veg_type} /> <b>{d.name}</b> <Spice level={d.spice_level} /></p>
                    <p className="sub">{rupees(d.price)}{d.allergens.length > 0 && `, contains ${d.allergens.map(allergenLabel).join(", ")}`}</p>
                  </div>
                  <button aria-label={`Add ${d.name}`} onClick={() => void add(d)}>Add</button>
                </li>
              ))}
            </ul>
          </section>
        </main>
      )}
    </div>
  );
}

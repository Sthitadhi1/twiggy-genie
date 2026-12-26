"use client";
import { useState } from "react";
import { ALLERGENS, DIETS, type Diet } from "@/lib/core/diet";
import { AREAS, CITIES, type City } from "@/lib/core/geo";
import { DishArt } from "./dish-art";

export type Profile = {
  name: string; city: string; area: string; address: string; diet: Diet; allergens: string[]; budget: number | null;
};
/** The part of a profile that decides what lands on the plate. */
export type Tastes = Pick<Profile, "diet" | "city" | "allergens">;

export const DIET_LABELS: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };
const DIET_CARDS: Record<Diet, { dish: string; means: string }> = {
  veg: { dish: "Paneer Butter Masala", means: "No meat, fish or egg" },
  jain: { dish: "Millet Khichdi", means: "Only Jain-friendly dishes" },
  eggetarian: { dish: "Egg Biryani", means: "Vegetarian, plus egg" },
  nonveg: { dish: "Butter Chicken", means: "Everything" },
};
export const allergenLabel = (a: string) => a.replace("_", " ");

const BUDGET = { min: 100, max: 2000, step: 50 };

export function ProfileFields({ initial, onTastes, onEdit }: { initial?: Profile; onTastes?: (t: Tastes) => void; onEdit?: () => void }) {
  const [tastes, setTastes] = useState<Tastes>({
    diet: initial?.diet ?? "veg", city: initial?.city ?? "Bengaluru", allergens: initial?.allergens ?? [],
  });
  const [budget, setBudget] = useState(initial?.budget ?? null);
  const [other, setOther] = useState("");
  const city = tastes.city as City;
  const own = tastes.allergens.filter((a) => !(ALLERGENS as readonly string[]).includes(a));

  function change(part: Partial<Tastes>) {
    const next = { ...tastes, ...part };
    setTastes(next);
    onTastes?.(next);
    onEdit?.();
  }
  function spend(amount: number | null) {
    setBudget(amount);
    onEdit?.();
  }
  const toggle = (a: string) =>
    change({ allergens: tastes.allergens.includes(a) ? tastes.allergens.filter((x) => x !== a) : [...tastes.allergens, a] });
  function addOther() {
    const a = other.trim().toLowerCase();
    if (a && !tastes.allergens.includes(a)) change({ allergens: [...tastes.allergens, a] });
    setOther("");
  }

  return (
    <>
      <fieldset>
        <legend>How do you eat?</legend>
        <div className="diets">
          {DIETS.map((d) => (
            <label key={d} className="diet">
              <input type="radio" name="diet" value={d} checked={tastes.diet === d} onChange={() => change({ diet: d })} />
              <DishArt name={DIET_CARDS[d].dish} />
              <span><b>{DIET_LABELS[d]}</b>{DIET_CARDS[d].means}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>What must never reach your plate?</legend>
        <div className="chips">
          {[...ALLERGENS, ...own].map((a) => (
            <label key={a} className="chip">
              <input type="checkbox" name="allergens" value={a} checked={tastes.allergens.includes(a)} onChange={() => toggle(a)} />{allergenLabel(a)}
            </label>
          ))}
          <span className="add-own">
            <input name="otherAllergen" aria-label="Another allergy" onBlur={addOther} placeholder="Something else" maxLength={40} value={other} onChange={(e) => setOther(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOther(); } }} />
            {other.trim() && <button type="button" className="plain" onClick={addOther}>Add</button>}
          </span>
        </div>
        {own.length > 0 && <p className="sub">Menus don&apos;t list {own.map(allergenLabel).join(" or ")}. Genie skips dishes named after it and warns you about the rest.</p>}
      </fieldset>

      <fieldset>
        <legend>What do you usually spend on an order?</legend>
        <div className="budget">
          <input type="range" aria-label="Usual budget in rupees" {...BUDGET} value={budget ?? BUDGET.max} onChange={(e) => spend(Number(e.target.value))} />
          <output>{budget ? `₹${budget.toLocaleString("en-IN")}` : "No limit"}</output>
          {budget !== null && <button type="button" className="plain" onClick={() => spend(null)}>No limit</button>}
        </div>
        <input type="hidden" name="budget" value={budget ?? ""} />
        <p className="sub">Genie searches within it, and asks twice before going over.</p>
      </fieldset>

      <fieldset>
        <legend>Where should it go?</legend>
        <div className="pair">
          <label>City
            <select name="city" value={city} onChange={(e) => change({ city: e.target.value })}>
              {CITIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Area
            <select name="area" key={city} onChange={onEdit} defaultValue={initial?.city === city ? initial.area : undefined}>
              {AREAS[city].map((a) => <option key={a.name}>{a.name}</option>)}
            </select>
          </label>
          <label>Flat and street
            <input name="address" required minLength={3} maxLength={200} autoComplete="street-address" onChange={onEdit} defaultValue={initial?.address} />
          </label>
          <label>Your name
            <input name="name" required maxLength={80} autoComplete="name" onChange={onEdit} defaultValue={initial?.name} />
          </label>
        </div>
      </fieldset>
    </>
  );
}

export function readProfile(form: FormData) {
  const text = (key: string) => String(form.get(key) ?? "");
  return {
    name: text("name"), city: text("city"), area: text("area"), address: text("address"), diet: text("diet"),
    // Includes an allergy that was typed but not added yet. Losing that one could hurt somebody.
    allergens: [...form.getAll("allergens").map(String), text("otherAllergen")].filter((a) => a.trim()), budget: Number(form.get("budget")) || null,
  };
}

"use client";
import { useState } from "react";
import { ALLERGENS, DIETS, type Diet } from "@/lib/core/diet";
import { AREAS, CITIES, type City } from "@/lib/core/geo";

export type Profile = {
  name: string; city: string; area: string; address: string; diet: Diet; allergens: string[]; budget: number | null;
};

const DIET_LABELS: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };
export const allergenLabel = (a: string) => a.replace("_", " ");

export function ProfileFields({ initial }: { initial?: Profile }) {
  const [city, setCity] = useState<City>((initial?.city as City) ?? "Bengaluru");
  const other = initial?.allergens.filter((a) => !(ALLERGENS as readonly string[]).includes(a)) ?? [];
  return (
    <>
      <label>Name<input name="name" required maxLength={80} autoComplete="name" defaultValue={initial?.name} /></label>
      <div className="pair">
        <label>City
          <select name="city" value={city} onChange={(e) => setCity(e.target.value as City)}>
            {CITIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>Area
          <select name="area" key={city} defaultValue={initial?.city === city ? initial.area : undefined}>
            {AREAS[city].map((a) => <option key={a.name}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <label>Flat and street
        <input name="address" required minLength={3} maxLength={200} autoComplete="street-address" defaultValue={initial?.address} />
      </label>
      <div className="pair">
        <label>Diet
          <select name="diet" defaultValue={initial?.diet ?? "veg"}>
            {DIETS.map((d) => <option key={d} value={d}>{DIET_LABELS[d]}</option>)}
          </select>
        </label>
        <label>Usual budget per order, ₹
          <input name="budget" type="number" min={50} max={100000} placeholder="No limit" defaultValue={initial?.budget ?? ""} />
        </label>
      </div>
      <fieldset>
        <legend>Allergies. Genie will never order these.</legend>
        <div className="checks">
          {ALLERGENS.map((a) => (
            <label key={a}><input type="checkbox" name="allergens" value={a} defaultChecked={initial?.allergens.includes(a)} />{allergenLabel(a)}</label>
          ))}
        </div>
        {other.map((a) => <input key={a} type="hidden" name="allergens" value={a} />)}
      </fieldset>
    </>
  );
}

export function readProfile(form: FormData) {
  const text = (key: string) => String(form.get(key) ?? "");
  return {
    name: text("name"), city: text("city"), area: text("area"), address: text("address"), diet: text("diet"),
    allergens: form.getAll("allergens").map(String), budget: Number(form.get("budget")) || null,
  };
}

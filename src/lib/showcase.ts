import dishRows from "../../data/dishes.json";
import restaurantRows from "../../data/restaurants.json";
import type { DishFacts, VegType } from "./core/diet";

export type ShowcaseDish = DishFacts & { cuisine: string; cities: string[] };

/** One entry per kind of dish ("Masala Dosa (Large)" counts as Masala Dosa), with the cities that sell it now. */
export const showcase: ShowcaseDish[] = (() => {
  const open = new Map(restaurantRows.filter((r) => r.is_open).map((r) => [r.id, r]));
  const kinds = new Map<string, ShowcaseDish>();
  for (const d of dishRows) {
    const r = open.get(d.restaurant_id);
    if (!r) continue;
    const name = d.name.replace(/ \((Combo|Large|Regular|Special)\)$/, "");
    const kind = kinds.get(name) ?? { name, vegType: d.veg_type as VegType, jainFriendly: d.jain_friendly, allergens: d.allergens, cuisine: r.cuisine, cities: [] };
    if (!kind.cities.includes(r.city)) kind.cities.push(r.city);
    kinds.set(name, kind);
  }
  return [...kinds.values()];
})();

import { allergenConflicts, dietAllows, type Diet } from "@/lib/core/diet";
import type { ShowcaseDish } from "@/lib/showcase";

const SEATS = 6;

/** What this person can order in their city, and six of those dishes, one cuisine at a time so the plate looks varied. */
export function plateFor(menu: ShowcaseDish[], who: { diet: Diet; city: string; allergens: string[] }) {
  const sold = menu.filter((d) => d.cities.includes(who.city));
  const fits = sold.filter((d) => dietAllows(who.diet, d) && !allergenConflicts(d, who.allergens).length);
  const byCuisine = [...new Set(fits.map((d) => d.cuisine))].map((c) => fits.filter((d) => d.cuisine === c));
  const plate: ShowcaseDish[] = [];
  for (let round = 0; plate.length < Math.min(SEATS, fits.length); round++)
    for (const list of byCuisine) if (list[round] && plate.length < SEATS) plate.push(list[round]!);
  return { sold: sold.length, fits: fits.length, dishes: plate.map((d) => ({ id: d.name, name: d.name })) };
}

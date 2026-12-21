import { count } from "drizzle-orm";
import type { Db } from "./index";
import { dishes, restaurants } from "./schema";
import type { Allergen, VegType } from "../core/diet";
import dishRows from "../../../data/dishes.json";
import restaurantRows from "../../../data/restaurants.json";

const CHUNK = 500;

export async function seed(db: Db): Promise<void> {
  const [row] = await db.select({ n: count() }).from(dishes);
  if (row && row.n >= dishRows.length) return;
  await db.insert(restaurants).values(
    restaurantRows.map((r) => ({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description,
      lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    })),
  ).onConflictDoNothing();
  for (let i = 0; i < dishRows.length; i += CHUNK) {
    await db.insert(dishes).values(
      dishRows.slice(i, i + CHUNK).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type as VegType,
        jainFriendly: d.jain_friendly, spiceLevel: d.spice_level, allergens: d.allergens as Allergen[],
        price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      })),
    ).onConflictDoNothing();
  }
}

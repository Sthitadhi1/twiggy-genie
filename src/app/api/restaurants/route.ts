import { z } from "zod";
import { searchRestaurants } from "@/lib/commerce";
import { DIETS } from "@/lib/core/diet";
import { userRoute } from "@/lib/http";

const bool = z.enum(["true", "false"]).transform((v) => v === "true").optional();
const num = z.coerce.number().optional();
const schema = z.object({
  query: z.string().max(100).optional(),
  cuisine: z.string().max(40).optional(),
  veg_only: bool,
  diet: z.enum(DIETS).optional(),
  avoid_allergens: z.string().transform((s) => s.split(",")).optional(),
  max_price: num,
  min_rating: num,
  max_eta_minutes: num,
  min_spice: num,
  max_spice: num,
  sort_by: z.enum(["rating", "price", "eta"]).optional(),
  include_closed: bool,
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

export const GET = userRoute(async ({ req, db, user }) =>
  Response.json(await searchRestaurants(db, user, schema.parse(Object.fromEntries([...new URL(req.url).searchParams].filter(([, value]) => value !== ""))))));

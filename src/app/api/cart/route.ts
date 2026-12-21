import { z } from "zod";
import { addToCart, clearCart, viewCart } from "@/lib/commerce";
import { DIETS } from "@/lib/core/diet";
import { userRoute } from "@/lib/http";

const schema = z.object({
  dish_id: z.string(),
  quantity: z.number().int().optional(),
  mode: z.enum(["add", "set"]).optional(),
  replace_cart: z.boolean().optional(),
  avoid_allergens: z.array(z.string()).optional(),
  diet: z.enum(DIETS).optional(),
  max_total: z.number().positive().optional(),
});

export const GET = userRoute(async ({ db, user }) => Response.json(await viewCart(db, user)));
export const POST = userRoute(async ({ req, db, user }) =>
  Response.json(await addToCart(db, user, schema.parse(await req.json()))));
export const DELETE = userRoute(async ({ db, user }) => Response.json(await clearCart(db, user)));

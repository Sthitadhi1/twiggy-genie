/** Group orders: friends with the link add dishes to one user's cart. They can't see private details, remove, or order. */
import { randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { addToCart, getMenu, viewCart, type User } from "./commerce";
import type { Db } from "./db";
import { groupLinks, users } from "./db/schema";
import { GUEST_NAME } from "./auth";
import { CommerceError } from "./core/errors";
import { sha256 } from "./ids";

const LINK_HOURS = 6;
const ENDED = "This group order is over, or the link was replaced. Ask your friend for a new one.";

/** A new link replaces the old one, so sharing again also locks out whoever had the last link. */
export async function createGroupLink(db: Db, user: User): Promise<string> {
  if (!(await viewCart(db, user)).restaurant)
    throw new CommerceError("CART_EMPTY", "Add a dish first, so your friends know which restaurant you're ordering from.");
  const token = randomBytes(18).toString("base64url");
  const row = { hash: sha256(token), expiresAt: new Date(Date.now() + LINK_HOURS * 3_600_000) };
  await db.insert(groupLinks).values({ userId: user.id, ...row }).onConflictDoUpdate({ target: groupLinks.userId, set: row });
  return token;
}

async function hostOf(db: Db, token: string): Promise<User> {
  const [row] = await db.select({ user: users }).from(groupLinks).innerJoin(users, eq(groupLinks.userId, users.id))
    .where(and(eq(groupLinks.hash, sha256(token)), gt(groupLinks.expiresAt, new Date())));
  if (!row) throw new CommerceError("GROUP_LINK_INVALID", ENDED);
  return row.user;
}

/** Only what a friend needs: no address, budget, diet or allergies. */
export async function viewGroup(db: Db, token: string) {
  const host = await hostOf(db, token);
  const cart = await viewCart(db, host);
  const menu = cart.restaurant ? await getMenu(db, host, cart.restaurant.restaurant_id) : null;
  return {
    host: host.name === GUEST_NAME ? "Your friend" : host.name.split(" ")[0]!,
    restaurant: menu && { name: menu.restaurant.name, cuisine: menu.restaurant.cuisine },
    items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, added_by: i.added_by })),
    dishes: (menu?.dishes ?? []).filter((d) => d.can_order).map((d) => ({
      dish_id: d.dish_id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens,
    })),
  };
}
export type GroupView = Awaited<ReturnType<typeof viewGroup>>;

/** What a friend hears instead of the host's allergies, diet or spending limit. */
const PRIVATE = new Set(["ALLERGEN_CONFLICT", "DIET_CONFLICT", "OVER_MAX_TOTAL", "DIFFERENT_RESTAURANT", "DISH_NOT_FOUND"]);

export const groupAddSchema = z.object({
  name: z.string().trim().max(24).regex(/^[\p{L}\p{M}'-]+(?: [\p{L}\p{M}'-]+){0,2}$/u, "Use up to three words, with letters only."),
  dish_id: z.string().max(20),
});

export async function addAsFriend(db: Db, token: string, input: z.output<typeof groupAddSchema>): Promise<GroupView> {
  const host = await hostOf(db, token);
  if (!(await viewCart(db, host)).restaurant) throw new CommerceError("GROUP_LINK_INVALID", ENDED);
  try {
    await addToCart(db, host, { dish_id: input.dish_id }, input.name);
  } catch (e) {
    if (e instanceof CommerceError && PRIVATE.has(e.code)) throw new CommerceError("INVALID_INPUT", "That dish can't be added to this order. Pick another one from the list.");
    throw e;
  }
  return viewGroup(db, token);
}

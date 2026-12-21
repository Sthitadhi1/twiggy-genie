/**
 * Every rule that keeps an order safe lives here, below both the REST API and the MCP server.
 * No caller, and no model, can skip it.
 */
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "./db";
import { cartItems, carts, confirmations, dishes, orders, restaurants, users } from "./db/schema";
import type { CartConstraints } from "./db/schema";
import { allergenConflicts, dietAllows, normalizeAllergens, stricterDiet, type Diet } from "./core/diet";
import { CommerceError } from "./core/errors";
import { distanceKm, travelMinutes } from "./core/geo";
import { buildTimetable, isCancellable, statusAt } from "./core/lifecycle";
import { safeDescription } from "./core/untrusted";
import { newId, sha256 } from "./ids";

export type User = typeof users.$inferSelect;
const addressOf = (u: User) => `${u.address}, ${u.area}, ${u.city}`;

type Dish = typeof dishes.$inferSelect;
type Restaurant = typeof restaurants.$inferSelect;
type Order = typeof orders.$inferSelect;

export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MINUTES = 10;
const MAX_QUANTITY = 50;
const DISHES_PER_RESTAURANT = 5;

type Limits = { diet: Diet; avoid: string[] };

/** The profile plus whatever was stated for this order. Stated limits only ever add to the profile. */
function limitsFor(user: User, stated: Pick<CartConstraints, "diet" | "avoid_allergens"> = {}): Limits {
  return {
    diet: stricterDiet(user.diet, stated.diet),
    avoid: normalizeAllergens([...user.allergens, ...(stated.avoid_allergens ?? [])]),
  };
}

function blockedReasons(dish: Dish, limits: Limits): string[] {
  const reasons = allergenConflicts(dish, limits.avoid).map((a) => `contains ${a}`);
  if (!dietAllows(limits.diet, dish)) reasons.push(`not ${limits.diet}`);
  return reasons;
}

function dishView(dish: Dish, travel: number) {
  return {
    dish_id: dish.id,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens as string[],
    price: dish.price,
    rating: dish.rating,
    eta_minutes: dish.prepMinutes + travel,
  };
}

function restaurantView(r: Restaurant, user: User) {
  return {
    restaurant_id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: safeDescription(r),
    rating: r.rating,
    price_band: r.priceBand,
    open_hours: r.openHours,
    is_open: r.isOpen,
    distance_km: Math.round(distanceKm(r, user) * 10) / 10,
    travel_minutes: travelMinutes(r, user),
  };
}

// ---------------------------------------------------------------- search

export type SearchInput = {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  diet?: Diet;
  avoid_allergens?: string[];
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  sort_by?: "rating" | "price" | "eta";
  include_closed?: boolean;
  limit?: number;
};

const FILLER = new Set(["a", "an", "the", "some", "food", "dish", "dishes", "from", "and", "with", "for", "please"]);
const words = (s: string) =>
  (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

function matchQuery(rows: { dish: Dish; restaurant: Restaurant }[], query?: string) {
  const wanted = words(query ?? "").filter((w) => !FILLER.has(w));
  if (!wanted.length) return rows;
  const having = (text: (r: (typeof rows)[number]) => string) =>
    rows.filter((r) => {
      const have = new Set(words(text(r)));
      return wanted.every((w) => have.has(w));
    });
  // Dish and cuisine first: "biryani" shouldn't list everything sold by a seafood place called Biryani Hub.
  const byDish = having((r) => `${r.dish.name} ${r.restaurant.cuisine}`);
  return byDish.length ? byDish : having((r) => `${r.dish.name} ${r.restaurant.cuisine} ${r.restaurant.name}`);
}

const SORTS = {
  rating: (a: Dish, b: Dish) => b.rating - a.rating || a.price - b.price,
  price: (a: Dish, b: Dish) => a.price - b.price || b.rating - a.rating,
  eta: (a: Dish, b: Dish) => a.prepMinutes - b.prepMinutes || b.rating - a.rating,
};

export async function searchRestaurants(db: Db, user: User, input: SearchInput) {
  const limits = limitsFor(user, { diet: input.diet, avoid_allergens: input.avoid_allergens });
  if (input.veg_only) limits.diet = stricterDiet(limits.diet, "veg");
  const maxPrice = input.max_price ?? user.budget ?? undefined;

  const rows = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(restaurants.city, user.city));
  const cuisine = input.cuisine?.trim().toLowerCase();
  const candidates = matchQuery(
    cuisine ? rows.filter((r) => r.restaurant.cuisine.toLowerCase().includes(cuisine.replace(/s$/, ""))) : rows,
    input.query,
  );

  // Each excluded dish is counted once, under the first rule that ruled it out, so callers can say why.
  const excluded = { allergens: 0, diet: 0, closed: 0, price: 0, eta: 0, spice: 0, rating: 0 };
  const kept = candidates.filter(({ dish, restaurant }) => {
    const reject = (why: keyof typeof excluded) => ((excluded[why] += 1), false);
    if (allergenConflicts(dish, limits.avoid).length) return reject("allergens");
    if (!dietAllows(limits.diet, dish)) return reject("diet");
    if (!restaurant.isOpen && !input.include_closed) return reject("closed");
    if (maxPrice !== undefined && dish.price > maxPrice) return reject("price");
    if (input.max_eta_minutes !== undefined && dish.prepMinutes + travelMinutes(restaurant, user) > input.max_eta_minutes)
      return reject("eta");
    if (dish.spiceLevel < (input.min_spice ?? 0) || dish.spiceLevel > (input.max_spice ?? 5)) return reject("spice");
    if (input.min_rating !== undefined && restaurant.rating < input.min_rating) return reject("rating");
    return true;
  });

  const groups = new Map<string, { restaurant: Restaurant; dishes: Dish[] }>();
  for (const { dish, restaurant } of kept) {
    const g = groups.get(restaurant.id) ?? { restaurant, dishes: [] };
    g.dishes.push(dish);
    groups.set(restaurant.id, g);
  }
  const sort = SORTS[input.sort_by ?? "rating"];
  const found = [...groups.values()].map(({ restaurant, dishes: list }) => {
    const view = restaurantView(restaurant, user);
    return {
      ...view,
      matching_dish_count: list.length,
      matching_dishes: list.sort(sort).slice(0, DISHES_PER_RESTAURANT).map((d) => dishView(d, view.travel_minutes)),
    };
  });
  const best = (r: (typeof found)[number]) => r.matching_dishes[0]!;
  found.sort((a, b) => {
    if (input.sort_by === "price") return best(a).price - best(b).price;
    if (input.sort_by === "eta") return best(a).eta_minutes - best(b).eta_minutes;
    return b.rating - a.rating;
  });

  return {
    applied: {
      city: user.city,
      diet: limits.diet,
      avoid_allergens: limits.avoid,
      max_price: maxPrice ?? null,
      max_price_from: input.max_price !== undefined ? "request" as const : user.budget ? "profile_budget" as const : null,
    },
    total_restaurants: found.length,
    restaurants: found.slice(0, input.limit ?? 5),
    excluded,
    usual: await usualDishes(db, user, limits),
  };
}

/** What this user orders most and can still order now. */
export async function usualDishes(db: Db, user: User, limits: Limits = limitsFor(user)) {
  const past = await db.select({ items: orders.items }).from(orders)
    .where(and(eq(orders.userId, user.id), isNull(orders.cancelledAt)))
    .orderBy(desc(orders.placedAt)).limit(50);
  const times = new Map<string, number>();
  for (const { items } of past) for (const i of items) times.set(i.dish_id, (times.get(i.dish_id) ?? 0) + 1);

  const usual = [];
  for (const [dishId, count] of [...times].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    const { dish, restaurant } = await findDish(db, dishId);
    if (!restaurant.isOpen || restaurant.city !== user.city || blockedReasons(dish, limits).length) continue;
    usual.push({
      dish_id: dish.id, name: dish.name, price: dish.price,
      restaurant_id: restaurant.id, restaurant_name: restaurant.name, times_ordered: count,
    });
  }
  return usual.slice(0, 3);
}

export async function getMenu(db: Db, user: User, restaurantId: string) {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId.trim().toUpperCase()));
  if (!restaurant) throw new CommerceError("RESTAURANT_NOT_FOUND", `There is no restaurant ${restaurantId}.`);
  const list = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurant.id)).orderBy(dishes.id);
  const limits = limitsFor(user);
  const view = restaurantView(restaurant, user);
  const deliverable = restaurant.isOpen && restaurant.city === user.city;
  return {
    restaurant: view,
    dishes: list.map((d) => {
      const blocked = blockedReasons(d, limits);
      return { ...dishView(d, view.travel_minutes), can_order: deliverable && !blocked.length, blocked_because: blocked };
    }),
  };
}

// ---------------------------------------------------------------- cart

async function findDish(db: Db, dishId: string) {
  const [row] = await db.select({ dish: dishes, restaurant: restaurants }).from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, dishId.trim().toUpperCase()));
  if (!row) throw new CommerceError("DISH_NOT_FOUND", `There is no dish ${dishId}. Use a dish_id from search_restaurants or get_menu.`);
  return row;
}

type CartState = {
  constraints: CartConstraints;
  restaurant: Restaurant | null;
  lines: { dish: Dish; quantity: number }[];
};

async function loadCart(db: Db, user: User, lock = false): Promise<CartState> {
  await db.insert(carts).values({ userId: user.id }).onConflictDoNothing();
  const query = db.select().from(carts).where(eq(carts.userId, user.id));
  const [cart] = lock ? await query.for("update") : await query;
  const rows = await db.select({ dish: dishes, restaurant: restaurants, quantity: cartItems.quantity }).from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, user.id)).orderBy(dishes.id);
  return {
    constraints: cart?.constraints ?? {},
    restaurant: rows[0]?.restaurant ?? null,
    lines: rows.map(({ dish, quantity }) => ({ dish, quantity })),
  };
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const totalOf = (lines: CartState["lines"]) => lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0);

function etaOf(cart: CartState, user: User): { prep: number; travel: number } {
  if (!cart.restaurant) return { prep: 0, travel: 0 };
  return { prep: Math.max(...cart.lines.map((l) => l.dish.prepMinutes)), travel: travelMinutes(cart.restaurant, user) };
}

function assertDeliverable(restaurant: Restaurant, user: User) {
  if (!restaurant.isOpen)
    throw new CommerceError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders. Pick another restaurant.`);
  if (restaurant.city !== user.city)
    throw new CommerceError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city} and doesn't deliver to ${user.city}.`);
}

/** Checked on every cart write, again at preview, and again when the order is placed. */
function assertCartAllowed(cart: CartState, user: User) {
  if (cart.restaurant) assertDeliverable(cart.restaurant, user);
  const limits = limitsFor(user, cart.constraints);
  for (const { dish } of cart.lines) {
    const conflicts = allergenConflicts(dish, limits.avoid);
    if (conflicts.length)
      throw new CommerceError("ALLERGEN_CONFLICT", `${dish.name} (${dish.id}) contains ${conflicts.join(" and ")}, which this user must avoid. It can't be ordered. Suggest a different dish.`);
    if (!dietAllows(limits.diet, dish))
      throw new CommerceError("DIET_CONFLICT", `${dish.name} (${dish.id}) doesn't fit a ${limits.diet} diet. It can't be ordered. Suggest a different dish.`);
  }
  const total = totalOf(cart.lines);
  const cap = cart.constraints.max_total;
  if (cap !== undefined && total > cap)
    throw new CommerceError("OVER_MAX_TOTAL", `That brings the total to ${rupees(total)}, above the ${rupees(cap)} limit set for this order. Choose something cheaper, or ask the user before raising max_total.`);
}

function cartView(cart: CartState, user: User) {
  const total = totalOf(cart.lines);
  const { prep, travel } = etaOf(cart, user);
  const limits = limitsFor(user, cart.constraints);
  const warnings: string[] = [];
  if (user.budget && total > user.budget)
    warnings.push(`The total of ${rupees(total)} is over the user's usual budget of ${rupees(user.budget)}. Tell them before ordering.`);
  if (total > HIGH_VALUE_LIMIT)
    warnings.push(`The total is above ${rupees(HIGH_VALUE_LIMIT)}, so the user must confirm twice.`);
  return {
    restaurant: cart.restaurant ? { restaurant_id: cart.restaurant.id, name: cart.restaurant.name } : null,
    items: cart.lines.map(({ dish, quantity }) => ({
      dish_id: dish.id, name: dish.name, quantity, unit_price: dish.price, line_total: dish.price * quantity,
      spice_level: dish.spiceLevel, veg_type: dish.vegType, allergens: dish.allergens as string[],
    })),
    total,
    eta_minutes: cart.lines.length ? prep + travel : null,
    limits: { diet: limits.diet, avoid_allergens: limits.avoid, max_total: cart.constraints.max_total ?? null },
    over_budget: !!user.budget && total > user.budget,
    warnings,
  };
}
export type CartView = ReturnType<typeof cartView>;

export const viewCart = async (db: Db, user: User) => cartView(await loadCart(db, user), user);

export type AddToCartInput = {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_cart?: boolean;
  avoid_allergens?: string[];
  diet?: Diet;
  max_total?: number;
};

export async function addToCart(db: Db, user: User, input: AddToCartInput): Promise<CartView> {
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? "add";
  if (!Number.isInteger(quantity) || quantity < 0 || (mode === "add" && quantity === 0))
    throw new CommerceError("INVALID_INPUT", "quantity must be a whole number of 1 or more, or 0 with mode \"set\" to remove a dish.");

  return db.transaction(async (tx) => {
    const { dish, restaurant } = await findDish(tx, input.dish_id);
    const current = await loadCart(tx, user, true);
    const existing = current.lines.find((l) => l.dish.id === dish.id);

    const startsOver = !!current.restaurant && current.restaurant.id !== restaurant.id;
    if (startsOver && quantity > 0 && !input.replace_cart)
      throw new CommerceError("DIFFERENT_RESTAURANT", `The cart holds dishes from ${current.restaurant!.name}, and one order can only come from one restaurant. If the user agrees to drop them, call again with replace_cart: true.`);
    if (mode === "set" && quantity === 0 && !existing)
      throw new CommerceError("NOT_IN_CART", `${dish.name} isn't in the cart.`);

    const kept = input.replace_cart ? [] : current.lines.filter((l) => l.dish.id !== dish.id);
    const before = input.replace_cart ? 0 : (existing?.quantity ?? 0);
    const nextQuantity = mode === "set" ? quantity : before + quantity;
    if (nextQuantity > MAX_QUANTITY)
      throw new CommerceError("QUANTITY_LIMIT", `An order can hold at most ${MAX_QUANTITY} of one dish.`);

    const old = current.constraints;
    const avoid = normalizeAllergens([...(old.avoid_allergens ?? []), ...(input.avoid_allergens ?? [])]);
    const diet = input.diet && old.diet ? stricterDiet(old.diet, input.diet) : (input.diet ?? old.diet);
    const maxTotal = input.max_total ?? old.max_total;
    const next: CartState = {
      constraints: {
        ...(avoid.length && { avoid_allergens: avoid }),
        ...(diet && { diet }),
        ...(maxTotal !== undefined && { max_total: maxTotal }),
      },
      restaurant: nextQuantity > 0 ? restaurant : kept.length ? current.restaurant : null,
      lines: (nextQuantity > 0 ? [...kept, { dish, quantity: nextQuantity }] : kept)
        .sort((a, b) => a.dish.id.localeCompare(b.dish.id)),
    };
    // Taking food out is always allowed, even when what's left has another problem.
    const onlyRemoves = !input.replace_cart && nextQuantity < before;
    if (!onlyRemoves) assertCartAllowed(next, user);

    if (input.replace_cart) await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    if (nextQuantity === 0) {
      await tx.delete(cartItems).where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dish.id)));
    } else {
      await tx.insert(cartItems).values({ userId: user.id, dishId: dish.id, quantity: nextQuantity })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity: nextQuantity } });
    }
    await tx.update(carts)
      .set({ restaurantId: next.restaurant?.id ?? null, constraints: next.constraints, updatedAt: new Date() })
      .where(eq(carts.userId, user.id));
    return cartView(next, user);
  });
}

/** Empties the cart and drops the limits stated for it. */
export async function clearCart(db: Db, user: User): Promise<CartView> {
  await db.transaction(async (tx) => {
    await loadCart(tx, user, true);
    await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    await tx.update(carts).set({ restaurantId: null, constraints: {}, updatedAt: new Date() }).where(eq(carts.userId, user.id));
  });
  return viewCart(db, user);
}

// ---------------------------------------------------------------- confirmation and orders

/** Changes whenever anything the user agreed to changes: dishes, quantities, prices or address. */
const cartHash = (cart: CartState, user: User) =>
  sha256(JSON.stringify([cart.lines.map((l) => [l.dish.id, l.quantity, l.dish.price]), addressOf(user), user.lat, user.lng]));

async function issueConfirmation(db: Db, user: User, cart: CartState, step: 1 | 2) {
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MINUTES * 60_000);
  const id = newId("conf", 16);
  await db.insert(confirmations).values({
    id, userId: user.id, cartHash: cartHash(cart, user), total: totalOf(cart.lines), step, expiresAt,
  });
  return { confirmation_id: id, expires_at: expiresAt.toISOString() };
}

function assertReady(cart: CartState, user: User) {
  if (!cart.lines.length) throw new CommerceError("CART_EMPTY", "The cart is empty. Add a dish first.");
  assertCartAllowed(cart, user);
}

export async function previewOrder(db: Db, user: User) {
  const cart = await loadCart(db, user);
  assertReady(cart, user);
  const view = cartView(cart, user);
  return {
    ...(await issueConfirmation(db, user, cart, 1)),
    ...view,
    delivery_address: addressOf(user),
    requires_second_confirmation: view.total > HIGH_VALUE_LIMIT,
    next_step: "Show this summary to the user and wait for an explicit yes. Then call place_order with confirmation_id.",
  };
}

export async function placeOrder(db: Db, user: User, confirmationId: string) {
  return db.transaction(async (tx) => {
    // The row lock makes two simultaneous calls with one id resolve to a single order.
    const [conf] = await tx.select().from(confirmations)
      .where(and(eq(confirmations.id, confirmationId.trim()), eq(confirmations.userId, user.id))).for("update");
    if (!conf) throw new CommerceError("CONFIRMATION_INVALID", "That confirmation_id isn't valid. Call preview_order, show the user the summary, and use the id it returns.");
    if (conf.consumedAt) throw new CommerceError("CONFIRMATION_USED", "That confirmation_id has already been used. Call track_order to see the latest order, or preview_order for a new one.");
    if (conf.expiresAt <= new Date()) throw new CommerceError("CONFIRMATION_EXPIRED", "That confirmation has expired. Call preview_order again and re-confirm with the user.");

    const cart = await loadCart(tx, user, true);
    assertReady(cart, user);
    if (conf.cartHash !== cartHash(cart, user))
      throw new CommerceError("CART_CHANGED", "The cart or address changed after the preview. Call preview_order again and re-confirm with the user.");

    const now = new Date();
    await tx.update(confirmations).set({ consumedAt: now }).where(eq(confirmations.id, conf.id));
    const total = totalOf(cart.lines);

    if (total > HIGH_VALUE_LIMIT && conf.step === 1) {
      return {
        placed: false,
        order: null,
        second_confirmation: await issueConfirmation(tx, user, cart, 2),
        message: `Not placed yet. The total is ${rupees(total)}, above ${rupees(HIGH_VALUE_LIMIT)}. Ask the user to confirm this amount again, and only after a second yes call place_order with second_confirmation.confirmation_id.`,
      };
    }

    const { prep, travel } = etaOf(cart, user);
    const [order] = await tx.insert(orders).values({
      id: newId("ord", 6), userId: user.id, restaurantId: cart.restaurant!.id, confirmationId: conf.id,
      items: cart.lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, quantity: l.quantity, unit_price: l.dish.price })),
      total, address: addressOf(user), etaMinutes: prep + travel, ...buildTimetable(now, prep, travel),
    }).returning();
    await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    await tx.update(carts).set({ restaurantId: null, constraints: {}, updatedAt: now }).where(eq(carts.userId, user.id));
    return {
      placed: true,
      order: orderView(order!, cart.restaurant!.name),
      second_confirmation: null,
      message: `Order placed with ${cart.restaurant!.name}.`,
    };
  });
}

function orderView(o: Order, restaurantName: string) {
  const status = statusAt(o, new Date());
  const reached: [string, Date][] = [
    ["PLACED", o.placedAt], ["ACCEPTED", o.acceptedAt], ["PREPARING", o.preparingAt],
    ["OUT_FOR_DELIVERY", o.outForDeliveryAt], ["DELIVERED", o.deliveredAt],
  ];
  const until = o.cancelledAt ?? new Date();
  const history = reached.filter(([, at]) => at <= until).map(([s, at]) => ({ status: s, at: at.toISOString() }));
  if (o.cancelledAt) history.push({ status: "CANCELLED", at: o.cancelledAt.toISOString() });
  return {
    order_id: o.id,
    status,
    restaurant: { restaurant_id: o.restaurantId, name: restaurantName },
    items: o.items,
    total: o.total,
    delivery_address: o.address,
    eta_minutes: o.etaMinutes,
    can_cancel: isCancellable(status),
    history,
  };
}
export type OrderView = ReturnType<typeof orderView>;

async function findOrder(db: Db, user: User, orderId?: string) {
  const [row] = await db.select({ order: orders, name: restaurants.name }).from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.userId, user.id), orderId ? eq(orders.id, orderId.trim()) : undefined))
    .orderBy(desc(orders.placedAt)).limit(1);
  if (!row) throw new CommerceError("ORDER_NOT_FOUND", orderId ? `You have no order ${orderId}.` : "You have no orders yet.");
  return row;
}

export async function trackOrder(db: Db, user: User, orderId?: string) {
  const { order, name } = await findOrder(db, user, orderId);
  return orderView(order, name);
}

export async function listOrders(db: Db, user: User) {
  const rows = await db.select({ order: orders, name: restaurants.name }).from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt)).limit(20);
  return rows.map((r) => orderView(r.order, r.name));
}

export async function cancelOrder(db: Db, user: User, orderId: string) {
  const { order, name } = await findOrder(db, user, orderId);
  const now = new Date();
  // The time check is in the UPDATE, so an order can't slip into preparation between read and write.
  const [cancelled] = await db.update(orders).set({ cancelledAt: now })
    .where(and(eq(orders.id, order.id), isNull(orders.cancelledAt), gt(orders.preparingAt, now))).returning();
  if (!cancelled)
    throw new CommerceError("NOT_CANCELLABLE", `Order ${order.id} is ${statusAt(order, now)}. Orders can only be cancelled before the kitchen starts preparing them.`);
  return orderView(cancelled, name);
}

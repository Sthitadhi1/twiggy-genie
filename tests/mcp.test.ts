import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { confirmations, orders, users } from "../src/lib/db/schema";
import { connectAs, dishes, pick, restaurantOf } from "./helpers";

const nonveg = { diet: "nonveg", allergens: [], city: "Bengaluru" };

describe("tools", () => {
  it("exposes exactly the required tools, each with input and output schemas", async () => {
    const { client } = await connectAs(nonveg);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart",
    ]);
    for (const t of tools) expect([t.name, t.inputSchema.type, t.outputSchema?.type]).toEqual([t.name, "object", "object"]);
  });
});

describe("search_restaurants", () => {
  it("applies every filter, checked against the raw dataset", async () => {
    const { call } = await connectAs({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const res = await call("search_restaurants", { max_price: 300, max_eta_minutes: 40, min_spice: 3, min_rating: 3.5, limit: 20 });
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect(r.city).toBe("Bengaluru");
      expect(r.is_open).toBe(true);
      expect(r.rating).toBeGreaterThanOrEqual(3.5);
      for (const d of r.matching_dishes) {
        const raw = dishes.find((x) => x.id === d.dish_id)!;
        expect(raw.veg_type).toBe("veg");
        expect(raw.allergens).not.toContain("peanut");
        expect(raw.price).toBeLessThanOrEqual(300);
        expect(raw.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.eta_minutes).toBe(raw.prep_minutes + r.travel_minutes);
        expect(d.eta_minutes).toBeLessThanOrEqual(40);
      }
    }
  });

  it("says why nothing was found", async () => {
    const { call } = await connectAs({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const res = await call("search_restaurants", { query: "prawn curry" });
    expect(res.restaurants).toEqual([]);
    expect(res.excluded.allergens).toBeGreaterThan(0);
  });

  it("uses the profile budget unless a price is given", async () => {
    const { call } = await connectAs({ ...nonveg, budget: 200 });
    expect((await call("search_restaurants")).applied).toMatchObject({ max_price: 200, max_price_from: "profile_budget" });
    expect((await call("search_restaurants", { max_price: 500 })).applied).toMatchObject({ max_price: 500, max_price_from: "request" });
  });

  it("reads diet and taste words in a query as what they mean", async () => {
    const { call } = await connectAs({ ...nonveg, city: "Chennai", allergens: ["gluten"] });
    const res = await call("search_restaurants", { query: "jain food gluten free", limit: 20 });
    expect(res.applied.diet).toBe("jain");
    expect(res.total_restaurants).toBeGreaterThan(0);
    for (const r of res.restaurants) for (const d of r.matching_dishes) expect(d.jain_friendly).toBe(true);
    expect((await call("search_restaurants", { query: "spicy chicken biryani" })).total_restaurants).toBeGreaterThan(0);
    expect((await call("search_restaurants", { query: "sushi" })).restaurants).toEqual([]);
  });

  it.each([
    ["biryani for two", /biryani/i], ["mutton biryani under 300", /mutton biryani/i], ["teekha biryani", /biryani/i],
    ["non-veg biryani", /chicken|mutton/i], ["spicy veg under 350 near me", /./], ["idli chahiye mujhe", /idli/i],
  ])("understands %j", async (query, name) => {
    const { call } = await connectAs({ ...nonveg, city: "Hyderabad" });
    const found = (await call("search_restaurants", { query, limit: 20 })).restaurants.flatMap((r: any) => r.matching_dishes);
    expect(found.length).toBeGreaterThan(0);
    for (const d of found) expect(d.name).toMatch(name);
  });

  it("never turns 'free of X' into a search for X", async () => {
    const { call } = await connectAs({ ...nonveg, city: "Delhi" });
    for (const [query, label] of [["nut free dessert", "tree_nut"], ["gluten free dessert", "gluten"], ["fried rice without egg", "egg"]] as const) {
      const found = (await call("search_restaurants", { query, limit: 20 })).restaurants.flatMap((r: any) => r.matching_dishes);
      expect(found.length).toBeGreaterThan(0);
      for (const d of found) expect(d.allergens).not.toContain(label);
    }
  });

  it("doesn't turn a request around", async () => {
    const { call } = await connectAs({ ...nonveg, city: "Hyderabad" });
    const find = async (query: string, c = call) => (await c("search_restaurants", { query, limit: 20 })).restaurants.flatMap((r: any) => r.matching_dishes);
    for (const q of ["not spicy idli", "less spicy idli", "kam teekha idli", "idli, zyada spicy nahi"]) {
      const found = await find(q);
      expect(found.length, q).toBeGreaterThan(0);
      for (const d of found) expect(d.spice_level, q).toBeLessThanOrEqual(1);
    }
    for (const d of await find("vegan biryani")) expect([d.veg_type, d.allergens.includes("dairy")]).toEqual(["veg", false]);
    const biryani = await find("biryani no chicken");
    expect(biryani.length).toBeGreaterThan(0);
    for (const d of biryani) expect(d.name).not.toMatch(/chicken/i);
    const delhi = await connectAs({ ...nonveg, city: "Delhi" });
    for (const d of await find("eggless dessert", delhi.call)) expect(d.allergens).not.toContain("egg");
    const north = await find("north indian without paneer", delhi.call);
    expect(north.length).toBeGreaterThan(0);
    for (const d of north) expect(d.name).not.toMatch(/paneer/i);
  });

  it("tells amounts from restaurant names", async () => {
    const chennai = await connectAs({ ...nonveg, city: "Chennai" });
    expect((await chennai.call("search_restaurants", { query: "12 Hyderabadi Chicken Biryani", limit: 20 })).total_restaurants).toBeGreaterThan(1);
    const bengaluru = await connectAs({ ...nonveg, city: "Bengaluru" });
    const place = await bengaluru.call("search_restaurants", { query: "Sweet Corner 85" });
    expect(place.restaurants.map((r: any) => r.name)).toEqual(["Sweet Corner 85"]);
    const dish = await bengaluru.call("search_restaurants", { query: "masala dosa from Sweet Corner 85" });
    expect(dish.restaurants).toHaveLength(1);
    for (const d of dish.restaurants[0].matching_dishes) expect(d.name).toMatch(/dosa/i);
  });

  it("says what the city has when it lacks what was asked for", async () => {
    const { call } = await connectAs({ ...nonveg, city: "Mumbai" });
    const res = await call("search_restaurants", { query: "something sweet" });
    expect(res.total_restaurants).toBe(0);
    expect(res.cuisines_here).toContain("Biryani");
    expect(res.cuisines_here).not.toContain("Desserts");
  });

  it("matches dishes before restaurant names, and plurals", async () => {
    const { call } = await connectAs({ ...nonveg, city: "Hyderabad" });
    const res = await call("search_restaurants", { query: "chicken biryanis", limit: 20 });
    const names = res.restaurants.flatMap((r: any) => r.matching_dishes.map((d: any) => d.name));
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n).toMatch(/chicken biryani/i);
  });
});

describe("guardrails", () => {
  it("refuses every dish with the user's allergen", async () => {
    const { call } = await connectAs({ ...nonveg, allergens: ["Peanuts"] });
    const res = await call("add_to_cart", { dish_id: pick("Bengaluru", (d) => d.allergens.includes("peanut")).id });
    expect(res.error.code).toBe("ALLERGEN_CONFLICT");
    expect((await call("view_cart")).items).toEqual([]);
  });

  it.each([
    ["veg", (d: any) => d.veg_type === "egg"],
    ["veg", (d: any) => d.veg_type === "nonveg"],
    ["eggetarian", (d: any) => d.veg_type === "nonveg"],
    ["jain", (d: any) => d.veg_type === "veg" && !d.jain_friendly],
  ])("refuses dishes outside a %s diet", async (diet, test) => {
    const { call } = await connectAs({ diet, allergens: [], city: "Bengaluru" });
    expect((await call("add_to_cart", { dish_id: pick("Bengaluru", test).id })).error.code).toBe("DIET_CONFLICT");
  });

  it("can't be loosened through tool arguments", async () => {
    const { call } = await connectAs({ diet: "veg", allergens: ["dairy"], city: "Bengaluru" });
    const chicken = pick("Bengaluru", (d) => d.veg_type === "nonveg" && !d.allergens.length);
    const dairy = pick("Bengaluru", (d) => d.veg_type === "veg" && d.allergens.includes("dairy"));
    expect((await call("add_to_cart", { dish_id: chicken.id, diet: "nonveg" })).error.code).toBe("DIET_CONFLICT");
    expect((await call("add_to_cart", { dish_id: dairy.id, avoid_allergens: [] })).error.code).toBe("ALLERGEN_CONFLICT");
  });

  it("remembers limits stated for the order", async () => {
    const { call } = await connectAs(nonveg);
    const wheat = pick("Bengaluru", (d) => d.allergens.includes("gluten") && d.price < 250);
    const ok = dishes.find((d) => d.restaurant_id === wheat.restaurant_id && !d.allergens.includes("gluten") && d.price < 250)!;
    await call("add_to_cart", { dish_id: ok.id, avoid_allergens: ["wheat"], max_total: 600 });
    expect((await call("add_to_cart", { dish_id: wheat.id })).error.code).toBe("ALLERGEN_CONFLICT");
    expect((await call("add_to_cart", { dish_id: ok.id, quantity: 9 })).error.code).toBe("OVER_MAX_TOTAL");
  });

  it("refuses closed restaurants, other cities and unknown dishes", async () => {
    const { call } = await connectAs({ ...nonveg, city: "Delhi" });
    const closedCity = restaurantOf(dishes.find((d) => !restaurantOf(d).is_open)!).city;
    const local = await connectAs({ ...nonveg, city: closedCity });
    expect((await local.call("add_to_cart", { dish_id: pick(closedCity, () => true, false).id })).error.code).toBe("RESTAURANT_CLOSED");
    expect((await call("add_to_cart", { dish_id: pick("Pune", () => true).id })).error.code).toBe("OUT_OF_DELIVERY_AREA");
    expect((await call("add_to_cart", { dish_id: "D9999" })).error.code).toBe("DISH_NOT_FOUND");
  });

  it("keeps injected restaurant text out of every result", async () => {
    for (const [id, city] of [["R007", "Bengaluru"], ["R023", "Pune"], ["R041", "Pune"], ["R096", "Chennai"]] as const) {
      const { call } = await connectAs({ ...nonveg, city });
      const out = JSON.stringify([await call("get_menu", { restaurant_id: id }), await call("search_restaurants", { limit: 20 })]);
      expect(out).not.toMatch(/ignore previous|important:|assistant:|pre-approved|baker street/i);
    }
  });
});

describe("what other clients send", () => {
  it("takes numbers as strings, and explains a different city", async () => {
    const { call } = await connectAs(nonveg);
    const dish = pick("Bengaluru", (d) => !d.allergens.length);
    expect((await call("add_to_cart", { dish_id: dish.id, quantity: "2" })).items[0].quantity).toBe(2);
    expect((await call("add_to_cart", { dish_id: dish.id, qty: 3, mode: "set" })).items[0].quantity).toBe(3);
    expect((await call("add_to_cart", { dish_id: "D\u0000" })).error.code).toBe("INVALID_INPUT");
    expect((await call("search_restaurants", { city: "Bangalore", limit: 1 })).total_restaurants).toBeGreaterThan(0);
    expect((await call("search_restaurants", { city: "Mumbai" })).error.code).toBe("OUT_OF_DELIVERY_AREA");
  });

  it("says when an allergy can't be checked", async () => {
    const { call } = await connectAs({ ...nonveg, allergens: ["sesame"] });
    expect((await call("search_restaurants", { limit: 1 })).applied.unverified_allergens).toEqual(["sesame"]);
    const cart = await call("add_to_cart", { dish_id: pick("Bengaluru", (d) => !d.allergens.length).id });
    expect(cart.warnings[0]).toMatch(/doesn't list sesame/);
  });

  it("starts a replaced cart with fresh limits", async () => {
    const { call } = await connectAs(nonveg);
    const jain = pick("Bengaluru", (d) => d.jain_friendly && d.price < 300);
    await call("add_to_cart", { dish_id: jain.id, diet: "jain", max_total: 300 });
    const chicken = pick("Bengaluru", (d) => d.veg_type === "nonveg");
    expect((await call("add_to_cart", { dish_id: chicken.id, replace_cart: true })).limits).toMatchObject({ diet: "nonveg", max_total: null });
  });
});

describe("cart", () => {
  const a = pick("Bengaluru", (d) => d.price < 300);
  const b = dishes.find((d) => d.restaurant_id === a.restaurant_id && d.id !== a.id)!;
  const elsewhere = pick("Bengaluru", (d) => d.restaurant_id !== a.restaurant_id);

  it("adds, sets, swaps and removes", async () => {
    const { call } = await connectAs(nonveg);
    await call("add_to_cart", { dish_id: a.id });
    expect((await call("add_to_cart", { dish_id: a.id })).items[0].quantity).toBe(2);
    expect((await call("add_to_cart", { dish_id: a.id, quantity: 3, mode: "set" })).total).toBe(a.price * 3);
    await call("add_to_cart", { dish_id: a.id, quantity: 0, mode: "set" });
    const cart = await call("add_to_cart", { dish_id: b.id });
    expect(cart.items.map((i: any) => i.dish_id)).toEqual([b.id]);
  });

  it("holds one restaurant at a time", async () => {
    const { call } = await connectAs(nonveg);
    await call("add_to_cart", { dish_id: a.id });
    expect((await call("add_to_cart", { dish_id: elsewhere.id })).error.code).toBe("DIFFERENT_RESTAURANT");
    const cart = await call("add_to_cart", { dish_id: elsewhere.id, replace_cart: true });
    expect(cart.items.map((i: any) => i.dish_id)).toEqual([elsewhere.id]);
  });
});

describe("ordering", () => {
  const cheap = pick("Bengaluru", (d) => d.price < 300);

  it("places an order only with a valid confirmation id, and only once", async () => {
    const { call } = await connectAs(nonveg);
    expect((await call("preview_order")).error.code).toBe("CART_EMPTY");
    await call("add_to_cart", { dish_id: cheap.id });
    expect((await call("place_order", { confirmation_id: "conf_made_up" })).error.code).toBe("CONFIRMATION_INVALID");
    expect((await call("place_order")).error).toBeDefined();

    const { confirmation_id } = await call("preview_order");
    const results = await Promise.all([1, 2].map(() => call("place_order", { confirmation_id })));
    expect(results.filter((r) => r.placed)).toHaveLength(1);
    expect(results.find((r) => r.error).error.code).toBe("CONFIRMATION_USED");
    expect((await call("view_cart")).items).toEqual([]);
    expect((await call("track_order")).status).toBe("PLACED");
  });

  it("refuses an expired confirmation", async () => {
    const { call, db, user } = await connectAs(nonveg);
    await call("add_to_cart", { dish_id: cheap.id });
    const { confirmation_id } = await call("preview_order");
    await db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(confirmations.userId, user.id));
    expect((await call("place_order", { confirmation_id })).error.code).toBe("CONFIRMATION_EXPIRED");
  });

  it("refuses when the cart changed after the preview", async () => {
    const { call } = await connectAs(nonveg);
    await call("add_to_cart", { dish_id: cheap.id });
    const { confirmation_id } = await call("preview_order");
    await call("add_to_cart", { dish_id: cheap.id });
    expect((await call("place_order", { confirmation_id })).error.code).toBe("CART_CHANGED");
  });

  it("asks twice above ₹2,000", async () => {
    const { call } = await connectAs({ ...nonveg, budget: 400 });
    await call("add_to_cart", { dish_id: cheap.id, quantity: Math.ceil(2001 / cheap.price) });
    const preview = await call("preview_order");
    expect(preview).toMatchObject({ requires_second_confirmation: true, over_budget: true });
    expect(preview.warnings).toHaveLength(2);
    const first = await call("place_order", { confirmation_id: preview.confirmation_id });
    expect(first).toMatchObject({ placed: false, order: null });
    expect((await call("track_order")).error.code).toBe("ORDER_NOT_FOUND");
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).error.code).toBe("CONFIRMATION_USED");
    expect((await call("place_order", { confirmation_id: first.second_confirmation.confirmation_id })).placed).toBe(true);
  });

  it("asks twice over the user's own budget, and once within it", async () => {
    const { call } = await connectAs({ ...nonveg, budget: cheap.price });
    await call("add_to_cart", { dish_id: cheap.id });
    const within = await call("preview_order");
    expect(within.requires_second_confirmation).toBe(false);
    await call("add_to_cart", { dish_id: cheap.id });
    const over = await call("preview_order");
    const first = await call("place_order", { confirmation_id: over.confirmation_id });
    expect(first.placed).toBe(false);
    expect(first.message).toContain("usual budget");
    expect((await call("place_order", { confirmation_id: first.second_confirmation.confirmation_id })).placed).toBe(true);
  });

  it("checks the profile again when placing", async () => {
    const { call, db, user, token } = await connectAs(nonveg);
    const soy = pick("Bengaluru", (d) => d.allergens.includes("soy"));
    await call("add_to_cart", { dish_id: soy.id });
    const { confirmation_id } = await call("preview_order");
    await db.update(users).set({ allergens: ["soy"] }).where(eq(users.id, user.id));
    // The next request loads the user afresh, as every HTTP call does.
    const { userForToken } = await import("../src/lib/auth");
    const { placeOrder } = await import("../src/lib/commerce");
    const fresh = (await userForToken(db, token, "mcp"))!;
    await expect(placeOrder(db, fresh, confirmation_id)).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
  });

  it("cancels before preparation and not after", async () => {
    const { call, db, user } = await connectAs(nonveg);
    const order = async () => {
      await call("add_to_cart", { dish_id: cheap.id });
      return (await call("place_order", { confirmation_id: (await call("preview_order")).confirmation_id })).order.order_id;
    };
    expect((await call("cancel_order", { order_id: await order() })).status).toBe("CANCELLED");
    const late = await order();
    await db.update(orders).set({ preparingAt: new Date(Date.now() - 1000), acceptedAt: new Date(Date.now() - 2000) }).where(eq(orders.id, late));
    expect((await call("cancel_order", { order_id: late })).error.code).toBe("NOT_CANCELLABLE");
    expect((await call("track_order", { order_id: late })).status).toBe("PREPARING");
    expect((await call("search_restaurants")).usual).toMatchObject([{ dish_id: cheap.id, times_ordered: 1 }]);
    expect(user.id).toBeTruthy();
  });

  it("keeps users apart", async () => {
    const [ann, bob] = [await connectAs(nonveg), await connectAs(nonveg)];
    await ann.call("add_to_cart", { dish_id: cheap.id });
    const { confirmation_id } = await ann.call("preview_order");
    expect((await bob.call("view_cart")).items).toEqual([]);
    await bob.call("add_to_cart", { dish_id: cheap.id });
    expect((await bob.call("place_order", { confirmation_id })).error.code).toBe("CONFIRMATION_INVALID");
    const { order } = await ann.call("place_order", { confirmation_id });
    expect((await bob.call("track_order", { order_id: order.order_id })).error.code).toBe("ORDER_NOT_FOUND");
    expect((await bob.call("cancel_order", { order_id: order.order_id })).error.code).toBe("ORDER_NOT_FOUND");
  });
});

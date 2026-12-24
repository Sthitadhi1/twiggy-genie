import {
  boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Allergen, Diet, VegType } from "../core/diet";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Limits the user stated for the current cart. They can only tighten the profile. */
export type CartConstraints = {
  avoid_allergens?: string[];
  diet?: Diet;
  max_total?: number;
};

export type OrderLine = { dish_id: string; name: string; quantity: number; unit_price: number };

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"), // null for eval users: they can only use bearer tokens
  city: text("city").notNull(),
  area: text("area").notNull(),
  address: text("address").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  diet: text("diet").$type<Diet>().notNull(),
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  budget: integer("budget"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Browser sessions and MCP bearer tokens. Only the SHA-256 of a token is stored. */
export const tokens = pgTable("tokens", {
  hash: text("hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"session" | "mcp">().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("tokens_user_idx").on(t.userId)]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  description: text("description").notNull(), // raw and untrusted: read it through safeDescription()
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city_idx").on(t.city)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<VegType>().notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: jsonb("allergens").$type<Allergen[]>().notNull(),
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [index("dishes_restaurant_idx").on(t.restaurantId)]);

/** One live cart per user, tied to one restaurant. */
export const carts = pgTable("carts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  constraints: jsonb("constraints").$type<CartConstraints>().notNull().default({}),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const cartItems = pgTable("cart_items", {
  userId: text("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
  /** Who added how many through a group link, e.g. {"Asha": 2}. The rest are the owner's. */
  friends: jsonb("friends").$type<Record<string, number>>().notNull().default({}),
}, (t) => [primaryKey({ columns: [t.userId, t.dishId] })]);

/** Lets anyone with the link add dishes to one user's cart, and nothing else. */
export const groupLinks = pgTable("group_links", {
  hash: text("hash").primaryKey(),
  userId: text("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
});

/** Issued by preview_order, spent by place_order. Bound to one user and one exact cart. */
export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cartHash: text("cart_hash").notNull(),
  total: integer("total").notNull(),
  /** 1 = from preview_order; 2 = the extra step for orders above the high-value limit. */
  step: integer("step").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  consumedAt: ts("consumed_at"),
}, (t) => [index("confirmations_user_idx").on(t.userId)]);

/** The simulator's timetable is fixed when the order is placed; status is read off the clock. */
export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  confirmationId: text("confirmation_id").notNull(),
  items: jsonb("items").$type<OrderLine[]>().notNull(),
  total: integer("total").notNull(),
  address: text("address").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  placedAt: ts("placed_at").notNull(),
  acceptedAt: ts("accepted_at").notNull(),
  preparingAt: ts("preparing_at").notNull(),
  outForDeliveryAt: ts("out_for_delivery_at").notNull(),
  deliveredAt: ts("delivered_at").notNull(),
  cancelledAt: ts("cancelled_at"),
}, (t) => [
  index("orders_user_idx").on(t.userId, t.placedAt),
  uniqueIndex("orders_confirmation_idx").on(t.confirmationId),
]);

/** Genie conversation state that the code, not the model, relies on. */
export const chats = pgTable("chats", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
  pendingConfirmationId: text("pending_confirmation_id"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("chats_user_idx").on(t.userId, t.updatedAt)]);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: ts("reset_at").notNull(),
});

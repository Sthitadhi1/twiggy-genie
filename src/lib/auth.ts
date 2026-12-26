import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db";
import { confirmations, groupLinks, rateLimits, tokens, users } from "./db/schema";
import type { User } from "./commerce";
import { DIETS, normalizeAllergens } from "./core/diet";
import { CommerceError, isDuplicate } from "./core/errors";
import { AREAS, CITIES, parseCity } from "./core/geo";
import { newId, sha256 } from "./ids";

const DAY_MS = 86_400_000;
export const SESSION_DAYS = 30;
const MCP_TOKEN_DAYS = 60;
const SWEEP_CHANCE = 0.02;

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", hash = ""] = stored.split(":");
  const expected = Buffer.from(hash, "hex");
  const actual = await scryptAsync(password, Buffer.from(salt, "hex"), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));

export async function issueToken(db: Db, userId: string, kind: "session" | "mcp"): Promise<string> {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  const days = kind === "session" ? SESSION_DAYS : MCP_TOKEN_DAYS;
  await db.insert(tokens).values({ hash: sha256(token), userId, kind, expiresAt: new Date(Date.now() + days * DAY_MS) });
  if (Math.random() < SWEEP_CHANCE) await sweepExpired(db);
  return token;
}

export async function userForToken(db: Db, token: string | undefined, kind: "session" | "mcp"): Promise<User | null> {
  if (!token) return null;
  const [row] = await db.select({ user: users }).from(tokens).innerJoin(users, eq(tokens.userId, users.id))
    .where(and(eq(tokens.hash, sha256(token)), eq(tokens.kind, kind), gt(tokens.expiresAt, new Date())));
  return row?.user ?? null;
}

export const revokeToken = (db: Db, token: string) => db.delete(tokens).where(eq(tokens.hash, sha256(token)));

/** Disconnects every assistant this user connected. */
export const revokeMcpTokens = (db: Db, user: User) =>
  db.delete(tokens).where(and(eq(tokens.userId, user.id), eq(tokens.kind, "mcp")));

const citySchema = z.string().transform((value, ctx) => {
  const city = parseCity(value);
  if (city) return city;
  ctx.addIssue({ code: "custom", message: `Twiggy delivers in ${CITIES.join(", ")}.` });
  return z.NEVER;
});
const allergensSchema = z.array(z.string().max(40)).max(20).transform(normalizeAllergens);

export const profileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  city: citySchema,
  area: z.string(),
  address: z.string().trim().min(3).max(200),
  diet: z.enum(DIETS),
  allergens: allergensSchema,
  budget: z.number().int().positive().max(100_000).nullable().default(null),
});

export const claimSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8, "Use at least 8 characters.").max(200),
});
export const signupSchema = profileSchema.extend(claimSchema.shape);

/** The brief's test profile. Only the diet is required, so a sparse test profile still works. */
export const evalProfileSchema = z.object({
  diet: z.enum(DIETS),
  allergens: allergensSchema.nullish(),
  city: citySchema.nullish(),
  budget: z.number().positive().max(10_000_000).nullish(),
});

function locate(p: z.output<typeof profileSchema>) {
  const area = AREAS[p.city].find((a) => a.name === p.area);
  if (!area) throw new CommerceError("INVALID_INPUT", `Pick a delivery area in ${p.city}.`);
  return {
    name: p.name, city: p.city, area: area.name, address: p.address, lat: area.lat, lng: area.lng,
    diet: p.diet, allergens: p.allergens, budget: p.budget,
  };
}

export async function signUp(db: Db, input: z.output<typeof signupSchema>): Promise<User> {
  const [user] = await db.insert(users)
    .values({ id: newId("usr"), email: input.email, passwordHash: await hashPassword(input.password), ...locate(input) })
    .onConflictDoNothing({ target: users.email }).returning();
  if (!user) throw new CommerceError("EMAIL_TAKEN", "An account with that email already exists. Log in instead.");
  return user;
}

export async function claimAccount(db: Db, user: User, input: z.output<typeof claimSchema>): Promise<void> {
  if (user.passwordHash) throw new CommerceError("INVALID_INPUT", "This account already has a login.");
  try {
    await db.update(users).set({ email: input.email, passwordHash: await hashPassword(input.password) }).where(eq(users.id, user.id));
  } catch (e) {
    // The unique index decides, so two guests claiming one email at the same moment can't both win.
    if (isDuplicate(e)) throw new CommerceError("EMAIL_TAKEN", "An account with that email already exists. Use another email.");
    throw e;
  }
}

export async function logIn(db: Db, email: string, password: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
  const ok = await verifyPassword(password, user?.passwordHash ?? (await DUMMY_HASH));
  if (!user?.passwordHash || !ok) throw new CommerceError("UNAUTHORIZED", "That email and password don't match.");
  return user;
}

export async function updateProfile(db: Db, user: User, input: z.output<typeof profileSchema>): Promise<User> {
  const [updated] = await db.update(users).set(locate(input)).where(eq(users.id, user.id)).returning();
  return updated!;
}

export const GUEST_NAME = "Guest";

export async function createEvalUser(db: Db, profile: z.output<typeof evalProfileSchema>, name = "Test user") {
  const id = newId("eval");
  const city = profile.city ?? "Bengaluru";
  const area = AREAS[city][0]!;
  const [user] = await db.insert(users).values({
    id, email: `${id}@eval.invalid`, name, city, area: area.name, address: "1 Test Street",
    lat: area.lat, lng: area.lng, diet: profile.diet, allergens: profile.allergens ?? [],
    budget: profile.budget ? Math.max(1, Math.round(profile.budget)) : null,
  }).returning();
  return { user: user!, token: await issueToken(db, id, "mcp") };
}

/** Logins for reviewers, listed in the README. They hold nothing but test data. */
export const DEMO_PASSWORD = "twiggy-demo-2026";
const DEMO_USERS = [
  { email: "veg@twiggy.example", name: "Meera", city: "Bengaluru", area: "Indiranagar", diet: "veg", allergens: ["peanut"], budget: 400 },
  { email: "nonveg@twiggy.example", name: "Kabir", city: "Hyderabad", area: "Banjara Hills", diet: "nonveg", allergens: [], budget: 600 },
];

export async function seedDemoUsers(db: Db): Promise<void> {
  for (const u of DEMO_USERS) {
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, u.email));
    if (!existing) await signUp(db, signupSchema.parse({ ...u, address: "12 Demo Road", password: DEMO_PASSWORD }));
  }
}

const LOGIN_TRIES = 10;
const LOGIN_WINDOW_SECONDS = 900;

/**
 * Counts per email and address together: counting by email alone would let anyone lock somebody else out. Every try
 * is counted before the password is checked, so parallel guesses can't slip past, and a right password is refunded.
 */
export async function logInThrottled(db: Db, email: string, password: string, ip: string): Promise<User> {
  const pair = `login:${ip}:${email.trim().toLowerCase()}`;
  const address = `login:${ip}`;
  await rateLimit(db, address, LOGIN_TRIES * 5, LOGIN_WINDOW_SECONDS);
  await rateLimit(db, pair, LOGIN_TRIES, LOGIN_WINDOW_SECONDS);
  const user = await logIn(db, email, password);
  await db.delete(rateLimits).where(eq(rateLimits.key, pair));
  await db.update(rateLimits).set({ count: sql`greatest(${rateLimits.count} - 1, 0)` }).where(eq(rateLimits.key, address));
  return user;
}

/** Clears out what has expired. Runs now and then as people sign in, because there is no background worker. */
export async function sweepExpired(db: Db): Promise<void> {
  const now = new Date();
  await db.delete(tokens).where(lt(tokens.expiresAt, now));
  await db.delete(groupLinks).where(lt(groupLinks.expiresAt, now));
  await db.delete(rateLimits).where(lt(rateLimits.resetAt, now));
  // Kept for a day, so a late "yes" still hears "expired" instead of "never existed".
  await db.delete(confirmations).where(lt(confirmations.expiresAt, new Date(now.getTime() - DAY_MS)));
}

/** A fixed-window counter in the database, because serverless instances don't share memory. */
export async function rateLimit(db: Db, key: string, max: number, windowSeconds: number): Promise<void> {
  const resetAt = new Date(Date.now() + windowSeconds * 1000);
  const [row] = await db.insert(rateLimits).values({ key, count: 1, resetAt })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.resetAt} <= now() then 1 else ${rateLimits.count} + 1 end`,
        resetAt: sql`case when ${rateLimits.resetAt} <= now() then excluded.reset_at else ${rateLimits.resetAt} end`,
      },
    }).returning();
  if (row && row.count > max) throw new CommerceError("RATE_LIMITED", "Too many requests. Wait a little and try again.");
}

import { expect, it, vi } from "vitest";
import { POST as evalToken } from "../src/app/api/eval/token/route";
import { GET, POST as mcp } from "../src/app/mcp/route";
import { PUT as saveProfile } from "../src/app/api/me/route";
import { POST as newMcpToken } from "../src/app/api/mcp-token/route";
import { claimAccount, claimSchema, createEvalUser, DEMO_PASSWORD, evalProfileSchema, logIn, logInThrottled, revokeMcpTokens, signUp, signupSchema, userForToken } from "../src/lib/auth";
import { logProblem } from "../src/lib/core/errors";
import { getDb } from "../src/lib/db";
import { users } from "../src/lib/db/schema";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/x", {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
  });
const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

it("turns a test profile into a working bearer token", async () => {
  const res = await evalToken(post({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));
  const { token } = await res.json();
  const listed = await mcp(post(listTools, { authorization: `Bearer ${token}` }));
  expect((await listed.json()).result.tools).toHaveLength(8);
});

it("accepts a sparse profile and rejects a bad one", async () => {
  expect((await evalToken(post({ diet: "eggetarian" }))).status).toBe(200);
  expect((await evalToken(post({ diet: "keto" }))).status).toBe(400);
  expect((await evalToken(post({ diet: "veg", city: "Paris" }))).status).toBe(400);
});

it("rejects missing and wrong tokens, and GET", async () => {
  for (const headers of [{}, { authorization: "Bearer nope" }]) {
    const res = await mcp(post(listTools, headers as Record<string, string>));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
  }
  expect(GET().status).toBe(405);
});

it("answers clients that send no useful Accept header", async () => {
  const { token } = await (await evalToken(post({ diet: "veg" }))).json();
  const res = await mcp(post(listTools, { authorization: `Bearer ${token}`, accept: "*/*" }));
  expect(res.status).toBe(200);
});

it("doesn't let an assistant's token touch the account, and can revoke it", async () => {
  const { token } = await (await evalToken(post({ diet: "veg" }))).json();
  const ctx = { params: Promise.resolve({}) };
  for (const route of [saveProfile, newMcpToken])
    expect((await route(post({ diet: "nonveg" }, { authorization: `Bearer ${token}` }), ctx)).status).toBe(401);
  const db = await getDb();
  await revokeMcpTokens(db, (await userForToken(db, token, "mcp"))!);
  expect(await userForToken(db, token, "mcp")).toBeNull();
});

it("lets a guest keep their profile by adding a login", async () => {
  const db = await getDb();
  const { user } = await createEvalUser(db, evalProfileSchema.parse({ diet: "jain", allergens: ["soy"] }));
  await claimAccount(db, user, claimSchema.parse({ email: "Keep@Example.com", password: "long enough" }));
  const back = await logIn(db, "keep@example.com", "long enough");
  expect(back).toMatchObject({ id: user.id, diet: "jain", allergens: ["soy"] });
  await expect(claimAccount(db, back, claimSchema.parse({ email: "x@example.com", password: "long enough" }))).rejects.toMatchObject({ code: "INVALID_INPUT" });
  const { user: other } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg" }));
  await expect(claimAccount(db, other, claimSchema.parse({ email: "keep@example.com", password: "long enough" }))).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
});

it("gives one email to one guest, even when several ask at once, and logs nothing private", async () => {
  const db = await getDb();
  const guests = await Promise.all([1, 2, 3, 4].map(() => createEvalUser(db, evalProfileSchema.parse({ diet: "veg" }))));
  const input = claimSchema.parse({ email: "race@example.com", password: "long enough" });
  const results = await Promise.all(guests.map(({ user }) => claimAccount(db, user, input).then(() => "ok", (e) => e.code)));
  expect(results.sort()).toEqual(["EMAIL_TAKEN", "EMAIL_TAKEN", "EMAIL_TAKEN", "ok"]);

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failed = await db.insert(users).values({ ...guests[0]!.user, id: "x", email: "race@example.com", passwordHash: "secret-hash" }).catch((e) => e);
  logProblem("test", failed);
  expect(log.mock.calls.flat().join(" ")).toContain("23505");
  expect(log.mock.calls.flat().join(" ")).not.toMatch(/secret-hash|race@example/);
  log.mockRestore();
});

it("rejects silly input without crashing", async () => {
  expect((await evalToken(post({ diet: "veg", budget: 1e12 }))).status).toBe(400);
  expect((await evalToken(post({ diet: "veg", allergens: ["a\u0000b"] }))).status).toBeLessThan(500);
});

it("slows down password guessing without locking the owner out", async () => {
  const db = await getDb();
  const guess = () => logInThrottled(db, "veg@twiggy.example", "wrong", "6.6.6.6");
  // All at once, so counting has to happen before checking.
  const codes = await Promise.all(Array.from({ length: 25 }, () => guess().catch((e) => e.code)));
  expect(codes.filter((c) => c === "UNAUTHORIZED")).toHaveLength(10);
  expect((await logInThrottled(db, "veg@twiggy.example", DEMO_PASSWORD, "1.2.3.4")).name).toBe("Meera");
});

it("signs up, logs in, and stores no plain password", async () => {
  const db = await getDb();
  const input = signupSchema.parse({
    email: "Asha@Example.com", password: "correct horse", name: "Asha", city: "Pune", area: "Kothrud",
    address: "4 Lane", diet: "veg", allergens: ["nuts"], budget: 400,
  });
  const user = await signUp(db, input);
  expect(user).toMatchObject({ email: "asha@example.com", allergens: ["peanut", "tree_nut"], area: "Kothrud" });
  expect(user.passwordHash).not.toContain("correct horse");
  expect((await logIn(db, "asha@example.com", "correct horse")).id).toBe(user.id);
  await expect(logIn(db, "asha@example.com", "wrong")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(logIn(db, "nobody@example.com", "wrong")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(signUp(db, input)).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
});

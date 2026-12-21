import { expect, it } from "vitest";
import { POST as evalToken } from "../src/app/api/eval/token/route";
import { GET, POST as mcp } from "../src/app/mcp/route";
import { logIn, signUp, signupSchema } from "../src/lib/auth";
import { getDb } from "../src/lib/db";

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

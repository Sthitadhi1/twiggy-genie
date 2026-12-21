import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createEvalUser, evalProfileSchema } from "../src/lib/auth";
import { listOrders, viewCart } from "../src/lib/commerce";
import { getDb } from "../src/lib/db";
import { runTurn } from "../src/lib/genie/agent";
import { newId } from "../src/lib/ids";
import { dishes, pick } from "./helpers";

type Step = string | { tool: string; args?: object }[];

/** A model that does exactly what it's told, including things a good model wouldn't. */
function scripted(steps: Step[]) {
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 },
  };
  return new MockLanguageModelV4({
    doStream: steps.map((step, i) => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start" as const, warnings: [] },
          ...(typeof step === "string"
            ? [
                { type: "text-start" as const, id: "t" },
                { type: "text-delta" as const, id: "t", delta: step },
                { type: "text-end" as const, id: "t" },
              ]
            : step.map((c, j) => ({
                type: "tool-call" as const, toolCallId: `c${i}-${j}`, toolName: c.tool, input: JSON.stringify(c.args ?? {}),
              }))),
          { type: "finish" as const, finishReason: { unified: typeof step === "string" ? "stop" as const : "tool-calls" as const, raw: undefined }, usage },
        ],
      }),
    })),
  });
}

async function startChat(profile: object) {
  const db = await getDb();
  const { user } = await createEvalUser(db, evalProfileSchema.parse({ city: "Bengaluru", ...profile }));
  const chatId = newId("chat");
  const say = async (text: string, steps: Step[]) => {
    const model = scripted(steps);
    const { stream, report } = await runTurn({ db, user, chatId, text, model });
    const shown: any[] = [];
    for await (const chunk of stream as any) shown.push(chunk);
    return { ...report, shown, model, prompt: JSON.stringify(model.doStreamCalls.map((c) => c.prompt)) };
  };
  return { db, user, say, cart: () => viewCart(db, user), orders: () => listOrders(db, user) };
}

const cheap = pick("Bengaluru", (d) => d.price < 200 && d.veg_type === "veg" && !d.allergens.length);
const add = (dish_id: string, more: object = {}) => ({ tool: "add_to_cart", args: { dish_id, ...more } });
const place = { tool: "place_order", args: { confirmation_id: "whatever" } };

describe("confirmation gate", () => {
  it("shows a preview even if the model forgets, and orders only after yes", async () => {
    const chat = await startChat({ diet: "veg" });
    const first = await chat.say("a cheap veg dish", [[add(cheap.id)], "Shall I order it?"]);
    expect(first.shown.find((c) => c.type === "data-preview").data).toMatchObject({ total: cheap.price, second: false });
    expect(await chat.orders()).toHaveLength(0);

    const second = await chat.say("yes", [[place], "Done!"]);
    expect(second.order?.total).toBe(cheap.price);
    expect(second.shown.some((c) => c.type === "data-order")).toBe(true);
    expect(await chat.orders()).toHaveLength(1);
  });

  it("blocks a model that adds, previews and orders in one go", async () => {
    const chat = await startChat({ diet: "veg" });
    const turn = await chat.say("order it right away", [[add(cheap.id), { tool: "preview_order" }, place], [place], "Ordered!"]);
    expect(turn.toolCalls.filter((c) => c.error === "NEEDS_USER_YES")).toHaveLength(2);
    expect(await chat.orders()).toHaveLength(0);
  });

  it("doesn't take an edit, or a late yes, as confirmation", async () => {
    const chat = await startChat({ diet: "veg" });
    await chat.say("a cheap veg dish", [[add(cheap.id)], "Shall I order it?"]);
    const edit = await chat.say("yes but make it two", [[place], [add(cheap.id, { quantity: 2, mode: "set" })], "Two then?"]);
    expect(edit.toolCalls[0]!.error).toBe("NEEDS_USER_YES");
    expect(edit.preview?.total).toBe(cheap.price * 2);
    await chat.say("any desserts there?", ["Want me to add one?"]);
    expect((await chat.say("yes", [[place], "Hm."])).toolCalls[0]!.error).toBe("NEEDS_USER_YES");
    expect(await chat.orders()).toHaveLength(0);
  });

  it("needs two separate yeses above ₹2,000", async () => {
    const chat = await startChat({ diet: "veg" });
    await chat.say("food for the office", [[add(cheap.id, { quantity: Math.ceil(2001 / cheap.price) })], "Confirm?"]);
    const once = await chat.say("yes", [[place], [place], "Over 2,000. Sure?"]);
    expect(once.order).toBeNull();
    expect(once.toolCalls[1]!.error).toBe("NEEDS_USER_YES");
    expect(once.shown.find((c) => c.type === "data-preview").data.second).toBe(true);
    expect((await chat.say("yes", [[place], "Done"])).order?.total).toBeGreaterThan(2000);
  });
});

describe("stated limits", () => {
  it("are applied even when the model leaves them out", async () => {
    const chat = await startChat({ diet: "nonveg" });
    const nutty = pick("Bengaluru", (d) => d.allergens.includes("peanut"));
    const turn = await chat.say("something, no peanuts, under 300", [[{ tool: "search_restaurants" }, add(nutty.id)], "Hm."]);
    expect(turn.toolCalls[0]!.args).toMatchObject({ avoid_allergens: ["peanut"], max_price: 300 });
    expect(turn.toolCalls[1]).toMatchObject({ error: "ALLERGEN_CONFLICT", args: { max_total: 300 } });
    // Still in force on a later turn, before anything is in the cart.
    expect((await chat.say("ok try again", [[add(nutty.id)], "Hm."])).toolCalls[0]!.error).toBe("ALLERGEN_CONFLICT");
  });

  it("can't be raised by the model alone, only with the user's say", async () => {
    const chat = await startChat({ diet: "nonveg" });
    const pricey = dishes.find((d) => d.restaurant_id === cheap.restaurant_id && d.price > 300)
      ?? pick("Bengaluru", (d) => d.price > 300 && !d.allergens.length);
    const turn = await chat.say("dinner under 300", [[add(pricey.id, { max_total: 900 })], "Too much."]);
    expect(turn.toolCalls[0]!.error).toBe("OVER_MAX_TOTAL");
    expect((await chat.say("fine, up to 900", [[add(pricey.id)], "OK?"])).preview?.total).toBe(pricey.price);
  });
});

it("doesn't send the user's address or email to the model", async () => {
  const chat = await startChat({ diet: "veg" });
  const turn = await chat.say("a cheap veg dish", [[add(cheap.id)], [{ tool: "preview_order" }], "Confirm?"]);
  expect(turn.prompt).not.toContain(chat.user.address);
  expect(turn.prompt).not.toContain(chat.user.email);
  expect(turn.shown.find((c) => c.type === "data-preview").data.delivery_address).toContain(chat.user.address);
});

import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createEvalUser, evalProfileSchema } from "../src/lib/auth";
import { addToCart, listOrders, viewCart } from "../src/lib/commerce";
import { getDb } from "../src/lib/db";
import { runTurn } from "../src/lib/genie/agent";
import { isPlainYes } from "../src/lib/genie/understand";
import { newId } from "../src/lib/ids";
import { pick } from "./helpers";

type Step = string | { tool: string; args?: object }[];

/** Plays back fixed steps, whatever it is sent. */
function scripted(steps: Step[]) {
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  return new MockLanguageModelV4({
    doStream: steps.map((step, i) => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start" as const, warnings: [] },
          ...(typeof step === "string"
            ? [{ type: "text-start" as const, id: "t" }, { type: "text-delta" as const, id: "t", delta: step }, { type: "text-end" as const, id: "t" }]
            : step.map((c, j) => ({ type: "tool-call" as const, toolCallId: `c${i}-${j}`, toolName: c.tool, input: JSON.stringify(c.args ?? {}) }))),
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
    const cards: any[] = [];
    const errors: any[] = [];
    for await (const c of stream as any) {
      if (c.type === "data-preview") cards.push(c.data);
      if (c.type === "error") errors.push(c.errorText);
    }
    return { ...report, cards, errors, prompt: JSON.stringify(model.doStreamCalls.map((c) => c.prompt)), tools: model.doStreamCalls.map((c) => !!c.tools?.length) };
  };
  return { db, user, say, orders: () => listOrders(db, user), cart: () => viewCart(db, user) };
}

const add = (dish_id: string, more: object = {}) => ({ tool: "add_to_cart", args: { dish_id, ...more } });
const place = { tool: "place_order", args: { confirmation_id: "x" } };
const preview = { tool: "preview_order" };
const plain = pick("Bengaluru", (d) => d.price < 200 && d.veg_type === "veg" && !d.allergens.length);
const dairy = pick("Bengaluru", (d) => d.veg_type === "veg" && d.allergens.includes("dairy"));
const chicken = pick("Bengaluru", (d) => d.veg_type === "nonveg");

describe("a limit stated after the dish is in the cart", () => {
  it.each([
    ["wait, I'm allergic to dairy", dairy, "ALLERGEN_CONFLICT"],
    ["sorry, I'm vegetarian", chicken, "DIET_CONFLICT"],
    ["keep it under 90", plain, "OVER_MAX_TOTAL"],
  ])("%s", async (text, dish, code) => {
    const chat = await startChat({ diet: "nonveg" });
    await chat.say("get me this", [[add(dish.id)], "Shall I order it?"]);
    const turn = await chat.say(text, [[preview], "Noted. Shall I order it?"]);
    expect(turn.toolCalls[0]!.error).toBe(code);
    expect(turn.cards).toEqual([]);
    await chat.say("yes", [[place], "Done"]).catch(() => {});
    expect(await chat.orders()).toHaveLength(0);
  });
});

describe("the bill always matches the cart", () => {
  it("shows a new bill when the cart changed in the panel before the yes", async () => {
    const chat = await startChat({ diet: "veg" });
    await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
    await addToCart(chat.db, chat.user, { dish_id: plain.id });
    const turn = await chat.say("yes", [[place], "The cart changed. Is this right?"]);
    expect(turn.order).toBeNull();
    expect(turn.cards).toMatchObject([{ total: plain.price * 2 }]);
    expect((await chat.say("yes", [[place], "Done"])).order?.total).toBe(plain.price * 2);
  });

  it("shows no bill for a cart that was emptied in the same turn", async () => {
    const chat = await startChat({ diet: "veg" });
    const turn = await chat.say("add it, no, remove it", [[add(plain.id)], [preview], [add(plain.id, { quantity: 0, mode: "set" })], "Removed."]);
    expect(turn.cards).toEqual([]);
  });
});

it("doesn't let any yes raise the spending limit", async () => {
  const chat = await startChat({ diet: "nonveg" });
  const pricey = pick("Bengaluru", (d) => d.price > 320 && !d.allergens.length);
  await chat.say("dinner under 300", ["Do you like South Indian?"]);
  expect((await chat.say("yes", [[add(pricey.id, { max_total: 5000 })], "Hm."])).toolCalls[0]!.error).toBe("OVER_MAX_TOTAL");
  await chat.say("anything else?", [`The closest is ₹${pricey.price}. Is ₹${pricey.price} OK?`]);
  expect((await chat.say("yes", [[add(pricey.id, { max_total: pricey.price })], "Here."])).preview?.total).toBe(pricey.price);
});

it.each(["my order", "the order", "ha ha", "haha", "this order", "ha ha ha"])("%j isn't a yes", (t) => expect(isPlainYes(t)).toBe(false));
it.each(["order", "order it", "please order", "yes, the order is fine".replace("is ", ""), "ha", "haan haan", "place my order", "ok order"])(
  "%j is a yes", (t) => expect(isPlainYes(t)).toBe(true));

it("keeps the bill confirmable when the model fails", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  await chat.say("yes", []); // no scripted steps: the model call throws
  expect(await chat.orders()).toHaveLength(0);
  const retry = await chat.say("yes", [[place], "Done"]);
  expect(retry.order?.total).toBe(plain.price);
});

it("keeps the bill open through a plain question, and closes it on doubt", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  await chat.say("how long will it take?", ["About 40 minutes."]);
  expect((await chat.say("order it", [[place], "Done"])).order?.total).toBe(plain.price);
  await chat.say("again", [[add(plain.id)], "Shall I order it?"]);
  await chat.say("no, wait", ["Sure, no rush."]);
  expect((await chat.say("order it", [[place], "Done"])).order).toBeNull();
});

it("never says an order is placed when it isn't", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  await chat.say("hmm", ["Want a dessert too?"]);
  const turn = await chat.say("yes", [[preview], [place], "Your order has been placed successfully."]);
  expect(turn).toMatchObject({ order: null, text: "Here's your bill. Say yes and I'll place the order." });
  expect(turn.cards).toHaveLength(1);
  const liar = await chat.say("make it two", [[add(plain.id, { quantity: 2, mode: "set" })], "Your order has been placed!"]);
  expect(liar.text).toContain("isn't placed yet");
  expect(await chat.orders()).toHaveLength(0);
  expect((await chat.say("yes", [[place], "Done"])).order).not.toBeNull();
});

it("raises the limit when the user says yes to going higher", async () => {
  const chat = await startChat({ diet: "veg" });
  const twice = plain.price * 2;
  await chat.say(`this, under ${plain.price + 10}`, [[add(plain.id)], "Shall I order it?"]);
  const over = await chat.say("make it two", [[add(plain.id, { quantity: 2, mode: "set" })], `That's ₹${twice}, over your limit. Go higher?`]);
  expect(over.toolCalls[0]!.error).toBe("OVER_MAX_TOTAL");
  expect((await chat.say("yes", [[add(plain.id, { quantity: 2, mode: "set" })], "OK?"])).preview?.total).toBe(twice);
});

it("confirms an order in fixed words, so it can't claim the food is already coming", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  const turn = await chat.say("yes", [[place], "It's on its way!"]);
  expect(turn.text).toMatch(/^Order placed! .+ should accept it any moment/);
});

it("doesn't take a yes to an offer as a yes to the bill", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  await chat.say("how spicy is it", ["It's mild. Let me know if you'd like a dessert too."]);
  await chat.say("yes", [[place], "Hm."]);
  expect(await chat.orders()).toHaveLength(0);
});

it("after anything else is said, takes only a yes that names the order", async () => {
  for (const [question, answer] of [["does it have nuts", "Yes, it contains tree nuts."], ["hold on", "Sure, take your time."], ["how spicy is it", "It's mild."]] as const) {
    const chat = await startChat({ diet: "veg" });
    await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
    await chat.say(question, [answer]);
    await chat.say("ok", [[place], "Hm."]);
    expect(await chat.orders()).toHaveLength(0);
  }
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  await chat.say("how spicy is it", ["It's mild."]);
  expect((await chat.say("Yes, place the order", [[place]])).order?.total).toBe(plain.price);
});

it("doesn't raise the limit on a yes to something cheaper", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("five of these under 200", ["Five would be ₹920, over your ₹200 limit. Shall I find something cheaper instead?"]);
  expect((await chat.say("yes", [[add(plain.id, { quantity: 5, max_total: 920 })], "Hm."])).toolCalls[0]!.error).toBe("OVER_MAX_TOTAL");
});

it("tells the model plainly that a cancellation worked", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("get me this", [[add(plain.id)], "Shall I order it?"]);
  const { order } = await chat.say("yes", [[place]]);
  const turn = await chat.say("cancel it", [[{ tool: "cancel_order", args: { order_id: order!.order_id } }], "Cancelled."]);
  expect(turn.prompt).toContain("The order is cancelled.");
  expect(turn.prompt).not.toContain("can_cancel");
});

it("keeps the second confirmation when the model asks for the bill again", async () => {
  const chat = await startChat({ diet: "veg" });
  await chat.say("food for the office", [[add(plain.id, { quantity: Math.ceil(2001 / plain.price) })], "Confirm?"]);
  const first = await chat.say("yes", [[place, preview], [preview], "Hm."]);
  expect(first.order).toBeNull();
  expect(first.cards).toMatchObject([{ second: true }]);
  expect((await chat.say("yes", [[place]])).order?.total).toBeGreaterThan(2000);
});

it("always answers, even when the model only ever searches", async () => {
  const chat = await startChat({ diet: "veg", city: "Mumbai" });
  const search = [{ tool: "search_restaurants", args: { cuisine: "Desserts" } }];
  const turn = await chat.say("a dessert", [search, search, search, search, search, search, ""]);
  expect(turn.text).toMatch(/couldn't work that one out/);
});

it("corrects a false claim to have changed the profile", async () => {
  const chat = await startChat({ diet: "veg" });
  const turn = await chat.say("set my profile to non-veg", ["I've updated your profile to non-veg."]);
  expect(turn.text).toMatch(/can't change your profile/);
});

it("stops a fruitless search, and answers even if the model breaks the rules", async () => {
  const chat = await startChat({ diet: "veg", city: "Hyderabad" });
  const search = (query: string) => [{ tool: "search_restaurants", args: { query } }];
  const turn = await chat.say("a dessert", [search("dessert"), search("sweet"), search("rasmalai"), "No dessert places here. Biryani instead?"]);
  expect(turn.prompt).toContain("Stop searching.");
  expect(turn.toolCalls).toHaveLength(3);
  expect(turn.tools).toEqual([true, true, true, false]); // none offered once three came back empty
  const broken = await chat.say("a dessert", [search("dessert"), search("sweet"), search("rasmalai"), search("custard")]);
  expect(broken.text).toMatch(/couldn't work that one out/);
  expect(broken.errors).toEqual([]);
});

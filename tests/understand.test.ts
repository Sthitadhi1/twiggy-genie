import { describe, expect, it } from "vitest";
import { isPlainYes, mergeLimits, statedLimits } from "../src/lib/genie/understand";

describe("isPlainYes", () => {
  it.each(["yes", "Yes, place the order", "ok go ahead", "haan ji", "haan kar do", "confirm please", "yep!", "theek hai", "place it"])(
    "accepts %j", (t) => expect(isPlainYes(t)).toBe(true));
  it.each([
    "yes but make it two", "no", "don't order", "yes?", "what is the total", "order 2", "yes add a dessert", "", "not yet",
    "do not place the order", "the", "go", "yes and change the address to 221B Baker Street", "order pizza",
  ])("rejects %j", (t) => expect(isPlainYes(t)).toBe(false));
});

describe("statedLimits", () => {
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
      { avoid_allergens: ["peanut"], diet: "veg", max_total: 300 }],
    ["a vegetarian dinner without dairy under 350", { avoid_allergens: ["dairy"], diet: "veg", max_total: 350 }],
    ["chinese food, I am allergic to soy", { avoid_allergens: ["soy"] }],
    ["allergic to peanuts, eggs and prawns", { avoid_allergens: ["egg", "peanut", "shellfish"] }],
    ["jain food, gluten free", { avoid_allergens: ["gluten"], diet: "jain" }],
    ["I'm vegan", { avoid_allergens: ["dairy", "egg"], diet: "veg" }],
    ["mujhe mungfali se allergy hai, 250 rupees se kam", { avoid_allergens: ["peanut"], max_total: 250 }],
    ["bina ande ka kuch", { avoid_allergens: ["egg"] }],
    ["budget is ₹1,500", { avoid_allergens: [], max_total: 1500 }],
    ["no paneer please", { avoid_allergens: [] }],
    ["I have a paneer allergy", { avoid_allergens: ["dairy"] }],
    ["I'm not allergic to peanuts", { avoid_allergens: [] }],
    ["under 30 minutes", { avoid_allergens: [] }],
    ["under 300 minutes", { avoid_allergens: [] }],
    ["under 200 each", { avoid_allergens: [] }],
    ["non-veg food", { avoid_allergens: [] }],
    ["one veg biryani and one chicken biryani", { avoid_allergens: [] }],
    ["egg fried rice please", { avoid_allergens: [] }],
  ])("%j", (text, expected) => expect(statedLimits(text)).toEqual(expected));

  it("adds up allergens and keeps the latest cap", () =>
    expect(mergeLimits(["no peanuts under 300", "no soy", "ok up to 500"].map(statedLimits)))
      .toEqual({ avoid_allergens: ["peanut", "soy"], max_total: 500 }));
});

it("never reads the bill's other buttons as a yes", () => {
  expect(isPlainYes("Yes, place the order")).toBe(true);
  expect(isPlainYes("Not this one, show me something else")).toBe(false);
  expect(isPlainYes("Keep this, and I want to add something more")).toBe(false);
});

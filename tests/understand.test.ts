import { describe, expect, it } from "vitest";
import { mergeLimits, statedLimits, withoutLimits } from "../src/lib/core/limits";
import { claimsProfileChange, isHinglish, isOrderPhrase, isPlainYes, offersToSpendMore } from "../src/lib/genie/understand";

describe("isPlainYes", () => {
  it.each(["yes", "Yes, place the order", "ok go ahead", "haan ji", "haan kar do", "confirm please", "yep!", "theek hai", "place it", "sounds good", "looks good!", "do it", "go for it", "yes bro", "yes that's right", "chalega", "👍"])(
    "accepts %j", (t) => expect(isPlainYes(t)).toBe(true));
  it.each([
    "yes but make it two", "no", "don't order", "yes?", "what is the total", "order 2", "yes add a dessert", "", "not yet",
    "do not place the order", "the", "go", "looks good but no onions", "sounds good, make it two", "is it good", "yes and change the address to 221B Baker Street", "order pizza",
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
    ["I have no allergies to peanuts", { avoid_allergens: [] }],
    ["I don't have a nut allergy", { avoid_allergens: [] }],
    ["no allergies to peanuts but I'm allergic to soy", { avoid_allergens: ["soy"] }],
    ["at most 12 pieces", { avoid_allergens: [] }],
    ["no peanuts allergic to dairy", { avoid_allergens: ["dairy", "peanut"] }],
    ["not allergic to nuts", { avoid_allergens: [] }],
    ["no peanuts allergy to dairy", { avoid_allergens: ["dairy", "peanut"] }],
    ["no nut allergy", { avoid_allergens: [] }],
    ["Kuchh teeka khana hai, teen sau ke andar, mungfali nahi.", { avoid_allergens: ["peanut"], max_total: 300 }],
    ["dinner under five hundred", { avoid_allergens: [], max_total: 500 }],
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

it("tells an order apart from an 'I see'", () => {
  expect(["Yes, place the order", "order it", "ok order kar do", "confirm the order"].map(isOrderPhrase)).toEqual([true, true, true, true]);
  expect(["ok", "yes", "theek hai", "place the order later"].map(isOrderPhrase)).toEqual([false, false, false, false]);
});
it("knows which replies offer to spend more", () => {
  expect(["That's ₹368. Go higher?", "Is ₹343 OK?", "Shall I find something cheaper?"].map(offersToSpendMore)).toEqual([true, true, false]);
  expect([
    "Five would go over your ₹200 limit, at ₹920. Shall I look for something else?",
    "I can't go above ₹200, and five cost ₹920. Want me to keep just one?",
  ].map(offersToSpendMore)).toEqual([false, false]);
});
it("knows Hinglish from English", () => {
  expect(["kuch teekha khana hai", "haan kar do", "मुझे डोसा चाहिए", "cancel it", "make it 3", "one masala dosa"].map(isHinglish)).toEqual([true, true, true, false, false, false]);
});
it("spots a claim to have changed the profile", () => {
  expect(["I've updated your profile to non-veg and found fish.", "Your profile has been updated.", "I have changed your address."].map(claimsProfileChange)).toEqual([true, true, true]);
  expect(["You can change your diet in your profile.", "I've added it to your cart. It fits your diet.", "I've set the quantity to two.",
    "I've switched it for a dish that suits your diet.", "I've updated your cart for your peanut allergy."].map(claimsProfileChange)).toEqual([false, false, false, false, false]);
});
it("takes limits out of a search", () => expect(withoutLimits("fried rice without egg under 300").trim().replace(/\s+/g, " ")).toBe("fried rice"));

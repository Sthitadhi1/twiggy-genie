/** Hard limits in people's own words: "no peanuts", "gluten-free", "I'm Jain", "under ₹300". Narrow on purpose. */
import { ALLERGEN_TERMS, normalizeAllergens, stricterDiet, type Diet } from "./diet";

export type Limits = { avoid_allergens: string[]; diet?: Diet; max_total?: number };

// "No paneer" is a taste, not a dairy allergy, so these count only when the user says allergy.
const TASTE_WORDS = new Set(["paneer", "cheese", "butter", "ghee", "curd", "cream", "dahi"]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ _]/g, "[ _-]");
const oneOf = (terms: string[]) => `(?:${terms.sort((a, b) => b.length - a.length).map(escape).join("|")})`;
const ANY = oneOf([...ALLERGEN_TERMS.keys()]);
const FIRM = oneOf([...ALLERGEN_TERMS.keys()].filter((t) => !TASTE_WORDS.has(t)));
const list = (term: string) => `${term}(?:\\s*(?:,|/|&|\\band\\b|\\bor\\b|\\baur\\b|\\bya\\b)+\\s*(?:no\\s+|any\\s+)?${term})*`;

const AVOID = [
  new RegExp(`(?<!\\bnot |n't |\\blonger )\\ballerg(?:ic|y|ies)\\s+(?:to|is|are|of)?\\s*(?:any\\s+)?(${list(ANY)})\\b`, "g"),
  new RegExp(`(?<!\\bno )\\b(${list(ANY)})\\s+(?:se\\s+|ki\\s+)?allerg(?:y|ic|ies)\\b`, "g"),
  new RegExp(`\\b(?:no|without|avoid|bina|minus|skip|zero|can't have|cannot have|can't eat)\\s+(?:any\\s+|the\\s+)?(${list(FIRM)})\\b(?!\\s+allerg(?:y|ies)\\b(?!\\s+to))`, "g"),
  new RegExp(`\\b(${list(FIRM)})[\\s-]+free\\b`, "g"),
  new RegExp(`\\b(${list(FIRM)})\\s+(?:nahi|nahin|mat|ke bina|ke bagair)\\b`, "g"),
];

// "No allergies to peanuts", "I don't have a nut allergy": taken out before anything else is read.
// Speech arrives without commas, so "no peanuts allergic to dairy" has to stay two allergies: the word "allergic"
// is only denied by a "not" right before it.
const DENIED = new RegExp([
  `\\b(?:no|don't have|do not have|haven't got)\\s+(?:any\\s+|an?\\s+)?(?:${ANY}\\s+allerg(?:y|ies)(?!\\s+to)|allerg(?:y|ies)(?:\\s+(?:to|of)\\s+(?:any\\s+)?${list(ANY)})?)\\b`,
  `\\b(?:not|never|isn't|no longer)\\s+allergic(?:\\s+to\\s+(?:any\\s+)?${list(ANY)})?\\b`,
].join("|"), "g");

const WHO = String.raw`\b(?:i'?m|i am|we'?re|we are|main|mai|hum)\s+(?:an?\s+|pure\s+|strictly\s+|strict\s+)*`;
const MEAL = String.raw`\s+(?:food|meal|meals|lunch|dinner|breakfast|snack|snacks|khana|thali|option|options|only)\b`;
const saysDiet = (word: string, text: string) =>
  new RegExp(`${WHO}${word}\\b|(?<!non[ -])\\b${word}${MEAL}|\\b(?:only|pure|strictly)\\s+${word}\\b`).test(text);

const MONEY = String.raw`(?:rs\.?|inr|₹|rupees)?\s*(\d{2,6})(?!\d)(?!\s*(?:min|km|%|people|calor|kcal|gram))`;
const CAP_BEFORE = new RegExp(String.raw`\b(?:under|below|within|less than|at most|max|maximum|up ?to|budget(?: of| is)?|(?:no|not) more than)\s*(?:of\s*)?${MONEY}`, "g");
const CAP_AFTER = /(\d{2,6})\s*(?:rs\.?|rupees|rupaye|₹)?\s*(?:se kam|ke andar|ke under|tak)\b/g;
const PER_ITEM = /^\s*(?:rs\.?|rupees)?\s*(?:each|per|a (?:person|head|dish|plate)|\/)/;

// Spoken amounts arrive as words: "teen sau ke andar", "under five hundred".
const SPOKEN = Object.fromEntries("ek one|do two|teen three|char chaar four|paanch panch five|chhe che six|saat seven|aath eight|nau nine".split("|").flatMap((ws, i) => ws.split(" ").map((w) => [w, i + 1])));
const HUNDREDS = new RegExp(`\\b(${Object.keys(SPOKEN).join("|")})\\s+(?:sau|hundred)\\b`, "g");
const tidy = (message: string) => message.toLowerCase().replace(/’/g, "'").replace(/(\d),(?=\d{3}\b)/g, "$1")
  .replace(HUNDREDS, (_, w: string) => String(SPOKEN[w]! * 100));
/** Nothing on any menu costs less than this, so "at most 12" is a count, not money. */
const LEAST_CAP = 50;

/** The message without its limits, so "fried rice without egg" is a search for fried rice. */
export const withoutLimits = (message: string) =>
  [DENIED, ...AVOID, CAP_BEFORE, CAP_AFTER].reduce((text, re) => text.replace(re, " "), tidy(message));

export function statedLimits(message: string): Limits {
  const text = tidy(message).replace(DENIED, " ");
  const avoid = AVOID.flatMap((re) => [...text.matchAll(re)])
    .flatMap((m) => m[1]!.match(new RegExp(ANY, "g")) ?? []);

  let diet: Diet | undefined;
  if (saysDiet("vegan", text)) {
    diet = "veg";
    avoid.push("dairy", "egg");
  }
  if (saysDiet("eggetarian", text)) diet = "eggetarian";
  if (saysDiet("(?:veg|vegetarian|shakahari)", text)) diet = "veg";
  if (saysDiet("jain", text)) diet = "jain";

  const caps = [...text.matchAll(CAP_BEFORE), ...text.matchAll(CAP_AFTER)]
    .filter((m) => !PER_ITEM.test(text.slice(m.index + m[0].length)))
    .map((m) => Number(m[1])).filter((n) => n >= LEAST_CAP);
  const max_total = caps.at(-1);
  return { avoid_allergens: normalizeAllergens(avoid), ...(diet && { diet }), ...(max_total && { max_total }) };
}

/** Allergens and diet add up over a chat. The latest spending limit wins. */
export function mergeLimits(all: Limits[]): Limits {
  return all.reduce<Limits>((sum, next) => {
    const diet = next.diet && sum.diet ? stricterDiet(sum.diet, next.diet) : (next.diet ?? sum.diet);
    const max_total = next.max_total ?? sum.max_total;
    return {
      avoid_allergens: normalizeAllergens([...sum.avoid_allergens, ...next.avoid_allergens]),
      ...(diet && { diet }),
      ...(max_total && { max_total }),
    };
  }, { avoid_allergens: [] });
}

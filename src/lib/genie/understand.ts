/**
 * The parts of a message the code must not leave to the model: a yes to an order, and hard limits.
 * Both are deliberately narrow. The model still handles everything looser.
 */
import { ALLERGEN_TERMS, normalizeAllergens, stricterDiet, type Diet } from "../core/diet";

// ---------------------------------------------------------------- yes

const YES = new Set([
  "yes", "yep", "yeah", "yup", "y", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "ahead", "place", "order",
  "haan", "han", "haa", "ha", "haanji", "bilkul", "theek", "thik", "kardo", "karo", "mangwao", "mangao", "mangwado",
]);
const YES_PADDING = new Set([
  "please", "pls", "plz", "go", "do", "it", "the", "this", "that", "my", "now", "again", "ji", "hai", "kar", "de", "dijiye",
  "looks", "good", "great", "perfect", "fine", "thanks", "i", "am", "im", "thats", "for", "me", "genie",
]);

/** True only when the whole message is agreement. "Yes but make it two" is an edit, so it isn't one. */
export function isPlainYes(text: string): boolean {
  if (text.includes("?")) return false;
  const words = text.toLowerCase().replace(/['’]/g, "").match(/[a-z0-9]+/g) ?? [];
  return words.length > 0 && words.length <= 8 && words.some((w) => YES.has(w)) && words.every((w) => YES.has(w) || YES_PADDING.has(w));
}

// ---------------------------------------------------------------- limits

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
  new RegExp(`\\b(?:no|without|avoid|bina|minus|skip|zero|can't have|cannot have|can't eat)\\s+(?:any\\s+|the\\s+)?(${list(FIRM)})\\b(?!\\s+allerg)`, "g"),
  new RegExp(`\\b(${list(FIRM)})[\\s-]+free\\b`, "g"),
  new RegExp(`\\b(${list(FIRM)})\\s+(?:nahi|nahin|mat|ke bina|ke bagair)\\b`, "g"),
];

const WHO = String.raw`\b(?:i'?m|i am|we'?re|we are|main|mai|hum)\s+(?:an?\s+|pure\s+|strictly\s+|strict\s+)*`;
const MEAL = String.raw`\s+(?:food|meal|meals|lunch|dinner|breakfast|snack|snacks|khana|thali|option|options|only)\b`;
const saysDiet = (word: string, text: string) =>
  new RegExp(`${WHO}${word}\\b|(?<!non[ -])\\b${word}${MEAL}|\\b(?:only|pure|strictly)\\s+${word}\\b`).test(text);

const MONEY = String.raw`(?:rs\.?|inr|₹|rupees)?\s*(\d{2,6})(?!\d)(?!\s*(?:min|km|%|people|calor|kcal|gram))`;
const CAP_BEFORE = new RegExp(String.raw`\b(?:under|below|within|less than|at most|max|maximum|up ?to|budget(?: of| is)?|(?:no|not) more than)\s*(?:of\s*)?${MONEY}`, "g");
const CAP_AFTER = /(\d{2,6})\s*(?:rs\.?|rupees|rupaye|₹)?\s*(?:se kam|ke andar|ke under|tak)\b/g;
const PER_ITEM = /^\s*(?:rs\.?|rupees)?\s*(?:each|per|a (?:person|head|dish|plate)|\/)/;

export function statedLimits(message: string): Limits {
  const text = message.toLowerCase().replace(/’/g, "'").replace(/(\d),(?=\d{3}\b)/g, "$1");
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
    .map((m) => Number(m[1]));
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

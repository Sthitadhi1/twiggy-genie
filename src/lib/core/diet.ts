export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];
export type VegType = "veg" | "egg" | "nonveg";

/** The allergens the menu data labels. */
export const ALLERGENS = ["gluten", "dairy", "egg", "soy", "peanut", "tree_nut", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

const SYNONYMS: Record<Allergen, string[]> = {
  gluten: ["wheat", "maida", "atta", "gehu", "gehun", "celiac", "coeliac"],
  dairy: ["milk", "lactose", "paneer", "cheese", "butter", "ghee", "curd", "cream", "doodh", "dahi"],
  egg: ["eggs", "anda", "ande"],
  soy: ["soya", "soybean", "soy sauce"],
  peanut: ["peanuts", "groundnut", "groundnuts", "mungfali", "moongphali", "moongfali"],
  tree_nut: [
    "tree nut", "tree nuts", "treenut", "treenuts", "tree_nuts", "cashew", "cashews", "almond", "almonds",
    "walnut", "walnuts", "pistachio", "pistachios", "kaju", "badam", "pista", "akhrot",
  ],
  shellfish: ["prawn", "prawns", "shrimp", "shrimps", "crab", "crabs", "lobster", "crustacean", "crustaceans", "jhinga"],
};

/** Every word a person might use for an allergen, mapped to the labels it covers. */
export const ALLERGEN_TERMS: ReadonlyMap<string, readonly Allergen[]> = new Map<string, Allergen[]>([
  ...ALLERGENS.flatMap((a) => [a, ...SYNONYMS[a]].map((term): [string, Allergen[]] => [term, [a]])),
  // A bare "nuts" is ambiguous, so it covers both kinds.
  ["nut", ["peanut", "tree_nut"]],
  ["nuts", ["peanut", "tree_nut"]],
]);

/**
 * Turns user wording into menu labels. A term the menu doesn't label (say "sesame") is kept as is:
 * see allergenConflicts for how it is handled.
 */
export function normalizeAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const term = raw.trim().toLowerCase().replace(/[-\s]+/g, " ");
    if (!term) continue;
    const known = ALLERGEN_TERMS.get(term) ?? ALLERGEN_TERMS.get(term.replace(/ /g, "_"));
    for (const a of known ?? [term]) out.add(a);
  }
  return [...out].sort();
}

export const isLabelled = (a: string): a is Allergen => (ALLERGENS as readonly string[]).includes(a);

export type DishFacts = {
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly string[];
};

/** For an allergen with no label we can still refuse a dish that is named after it ("fish" and Fish Fry). */
export function allergenConflicts(dish: DishFacts, avoid: readonly string[]): string[] {
  const name = dish.name.toLowerCase();
  return avoid.filter((a) => (isLabelled(a) ? dish.allergens.includes(a) : name.includes(a.replace(/s$/, ""))));
}

export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return dish.vegType !== "nonveg";
    case "veg": return dish.vegType === "veg";
    case "jain": return dish.vegType === "veg" && dish.jainFriendly;
  }
}

const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

/** A diet stated for one order may tighten the profile's diet, never loosen it. */
export const stricterDiet = (a: Diet, b?: Diet): Diet => (b && STRICTNESS[b] > STRICTNESS[a] ? b : a);

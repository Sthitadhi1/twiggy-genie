export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];
export type VegType = "veg" | "egg" | "nonveg";

/** The allergens the menu data labels. */
export const ALLERGENS = ["gluten", "dairy", "egg", "soy", "peanut", "tree_nut", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

const SYNONYMS: Record<Allergen, string[]> = {
  gluten: ["wheat", "barley", "rye", "semolina", "suji", "sooji", "maida", "atta", "gehu", "gehun", "celiac", "coeliac"],
  dairy: ["milk", "lactose", "whey", "casein", "yogurt", "yoghurt", "paneer", "cheese", "butter", "ghee", "curd", "cream", "doodh", "dahi"],
  egg: ["eggs", "anda", "ande"],
  soy: ["soya", "soybean", "soyabean", "soy bean", "soya bean", "soy sauce"],
  peanut: ["peanuts", "groundnut", "groundnuts", "mungfali", "moongphali", "moongfali"],
  tree_nut: [
    "tree nut", "tree nuts", "treenut", "treenuts", "tree_nuts", "cashew", "cashews", "almond", "almonds",
    "walnut", "walnuts", "pistachio", "pistachios", "hazelnut", "hazelnuts", "pecan", "pecans", "macadamia", "dry fruits", "dry fruit", "kaju", "badam", "pista", "akhrot",
  ],
  shellfish: ["shell fish", "squid", "oyster", "oysters", "mussel", "mussels", "clam", "clams", "prawn", "prawns", "shrimp", "shrimps", "crab", "crabs", "lobster", "crustacean", "crustaceans", "jhinga"],
};

/** Every word a person might use for an allergen, mapped to the labels it covers. */
export const ALLERGEN_TERMS: ReadonlyMap<string, readonly string[]> = new Map<string, string[]>([
  ...ALLERGENS.flatMap((a) => [a, ...SYNONYMS[a]].map((term): [string, string[]] => [term, [a]])),
  // A bare "nuts" is ambiguous, so it covers both kinds.
  ["nut", ["peanut", "tree_nut"]],
  ["nuts", ["peanut", "tree_nut"]],
  // Named after something they don't contain.
  ["soy milk", ["soy"]], ["almond milk", ["tree_nut"]], ["coconut milk", ["coconut"]], ["peanut butter", ["peanut"]],
  // Fish has no label of its own, so it is matched by dish name.
  ["seafood", ["shellfish", "fish"]],
  ["sea food", ["shellfish", "fish"]],
]);
const LONGEST_FIRST = [...ALLERGEN_TERMS.keys()].sort((a, b) => b.length - a.length);
const NOISE = /\b(?:from|since|childhood|birth|very|really|have|has|had|got|my|the|a|an|with|is|are|bad|serious|strong|slight|bit|little|kid|child|none|nothing|nil|na|no|not|any|all|to|of|am|i|im|severe|mild|allerg(?:y|ies|ic|en|ens)|intoleran(?:t|ce)|sensitiv(?:e|ity)|free|products?|items?|based)\b/g;

/**
 * Turns people's wording into menu labels: "Peanut allergy", "shell-fish" and "nuts, dairy" all work. Anything
 * unrecognised is kept, so it can still be matched by dish name and reported as unverifiable, never dropped.
 */
export function normalizeAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  const NONE = /^\W*(?:n\/?a|nil|none|no|nothing)\W*$/i;
  for (const entry of input.filter((s) => !NONE.test(s)).flatMap((s) => s.toLowerCase().split(/[,;/&+]|\band\b|\bor\b/))) {
    let rest = ` ${entry.replace(/[^\p{L}\p{M}\d]+/gu, " ").trim()} `;
    const whole = rest.trim();
    if (!whole) continue;
    let known = false;
    for (const term of LONGEST_FIRST) {
      const padded = ` ${term.replace(/_/g, " ")} `;
      if (!rest.includes(padded)) continue;
      rest = rest.replaceAll(padded, " ");
      for (const label of ALLERGEN_TERMS.get(term)!) out.add(label);
      known = true;
    }
    const unknown = rest.replace(NOISE, " ").replace(/\s+/g, " ").trim();
    // Beside a known allergen, a short leftover is another one ("peanut sesame seeds"). A long one is just talk.
    if (unknown.length > 2 && (!known || unknown.split(" ").length <= 2)) out.add(unknown);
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

/** Allergens the menu data says nothing about, so nobody can promise a dish is free of them. */
export const unverifiable = (avoid: readonly string[]) => avoid.filter((a) => !isLabelled(a) && a !== "fish");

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

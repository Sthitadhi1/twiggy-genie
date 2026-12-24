import type { CartView } from "@/lib/commerce";
import { rupees } from "./api";

type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One readable line per tool call: what Genie did, and what came back. */
export function describeTool(name: string, input: Data = {}, output?: Data): { did: string; got?: string; failed?: boolean } {
  const failed = !!output?.error;
  const problem = failed ? String(output!.error.message) : undefined;
  const line = (did: string, got?: string) => ({ did, got: problem ?? (output ? got : undefined), failed });
  switch (name) {
    case "search_restaurants": {
      const filters = [
        input.max_price && `up to ${rupees(input.max_price)}`,
        input.max_eta_minutes && `within ${input.max_eta_minutes} min`,
        input.min_spice && "spicy", input.max_spice !== undefined && "mild",
        input.avoid_allergens?.length && `no ${[...new Set<string>(input.avoid_allergens)].join(", ").replaceAll("_", " ")}`,
      ].filter(Boolean).join(", ");
      const what = [input.query, input.cuisine].filter(Boolean).join(", ") || "dishes";
      return line(`Searched for ${what}${filters ? ` (${filters})` : ""}`, output?.restaurants && plural(output.total_restaurants, "place") + " found");
    }
    case "get_menu": return line("Read a menu", output?.dishes && `${output.restaurant.name}, ${plural(output.dishes.length, "dish", "dishes")}`);
    case "add_to_cart":
      return line(input.mode === "set" ? (input.quantity === 0 ? "Removed a dish" : `Set the quantity to ${input.quantity}`) : "Added to the cart",
        output?.items && `${plural((output as CartView).items.reduce((n, i) => n + i.quantity, 0), "item")}, ${rupees(output.total)}`);
    case "view_cart": return line("Checked the cart", output?.items && rupees(output.total));
    case "preview_order": return line("Prepared the bill", output?.total && rupees(output.total));
    case "place_order": return output?.placed ? line("Placed the order", output.message) : line("Asked to place the order", "Needs one more yes");
    case "track_order": return line("Checked the order", output?.status && STATUS_LABELS[output.status]);
    case "cancel_order": return line("Cancelled the order", output?.status && STATUS_LABELS[output.status]);
    default: return line(name);
  }
}

export const STATUS_LABELS: Record<string, string> = {
  PLACED: "Order placed", ACCEPTED: "Accepted by the restaurant", PREPARING: "Being prepared",
  OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};

const EXCLUDED: Record<string, string> = {
  allergens: "with something you avoid", diet: "outside your diet", closed: "at closed places", price: "over the price",
  eta: "too slow", spice: "at another spice level", rating: "at lower-rated places",
};

/** What a tool call found, in words. The raw data stays available underneath. */
export function toolFacts(name: string, output?: Data): string[] {
  if (!output || output.error) return [];
  switch (name) {
    case "search_restaurants": {
      const out = Object.entries(output.excluded as Record<string, number>).filter(([, n]) => n > 0).map(([why, n]) => `${n} ${EXCLUDED[why]}`);
      return [
        ...output.restaurants.map((r: Data) => `${r.name}: ${r.matching_dishes.slice(0, 2).map((d: Data) => `${d.name}, ${rupees(d.price)}, ${d.eta_minutes} min`).join("; ")}`),
        ...(out.length ? [`Dishes left out: ${out.join(", ")}`] : []),
      ];
    }
    case "get_menu":
      return [`You can order ${output.dishes.filter((d: Data) => d.can_order).length} of ${output.dishes.length} dishes`];
    case "add_to_cart": case "view_cart": case "preview_order":
      return [...output.items.map((i: Data) => `${i.quantity} × ${i.name}, ${rupees(i.line_total)}`), ...(output.eta_minutes ? [`Arrives in about ${output.eta_minutes} min`] : [])];
    default: return [];
  }
}

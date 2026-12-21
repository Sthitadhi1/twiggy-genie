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

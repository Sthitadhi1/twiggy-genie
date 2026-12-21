import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEvalUser, evalProfileSchema } from "../src/lib/auth";
import { getDb } from "../src/lib/db";
import { createMcpServer } from "../src/lib/mcp";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";

export { dishes, restaurants };
export type DishRow = (typeof dishes)[number];

export const restaurantOf = (d: DishRow) => restaurants.find((r) => r.id === d.restaurant_id)!;

/** First dish in the raw dataset that fits, so tests don't rely on the code under test to find it. */
export function pick(city: string, test: (d: DishRow) => boolean, open = true): DishRow {
  const found = dishes.find((d) => restaurantOf(d).city === city && restaurantOf(d).is_open === open && test(d));
  if (!found) throw new Error("No such dish in the dataset");
  return found;
}

export async function connectAs(profile: Record<string, unknown>) {
  const db = await getDb();
  const { user, token } = await createEvalUser(db, evalProfileSchema.parse(profile));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([client.connect(clientSide), createMcpServer(db, user).connect(serverSide)]);
  await client.listTools(); // makes the client check every result against its output schema

  /** Returns the structured result, or { error } when the tool refused. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const res = await client.callTool({ name, arguments: args });
    if (!res.isError) return res.structuredContent;
    const text = (res.content as { text: string }[])[0]!.text;
    return text.startsWith("{") ? JSON.parse(text) : { error: { code: "SCHEMA", message: text } };
  };
  return { db, user, token, client, call };
}

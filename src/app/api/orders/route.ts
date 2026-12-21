import { z } from "zod";
import { listOrders, placeOrder } from "@/lib/commerce";
import { userRoute } from "@/lib/http";

const schema = z.object({ confirmation_id: z.string() });

export const GET = userRoute(async ({ db, user }) => Response.json({ orders: await listOrders(db, user) }));
export const POST = userRoute(async ({ req, db, user }) =>
  Response.json(await placeOrder(db, user, schema.parse(await req.json()).confirmation_id)));

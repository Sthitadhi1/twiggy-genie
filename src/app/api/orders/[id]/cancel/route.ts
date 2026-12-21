import { cancelOrder } from "@/lib/commerce";
import { userRoute } from "@/lib/http";

export const POST = userRoute<{ id: string }>(async ({ db, user, params }) => Response.json(await cancelOrder(db, user, params.id)));

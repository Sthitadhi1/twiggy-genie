import { previewOrder } from "@/lib/commerce";
import { userRoute } from "@/lib/http";

export const POST = userRoute(async ({ db, user }) => Response.json(await previewOrder(db, user)));

import { trackOrder } from "@/lib/commerce";
import { userRoute } from "@/lib/http";

export const GET = userRoute<{ id: string }>(async ({ db, user, params }) => Response.json(await trackOrder(db, user, params.id)));

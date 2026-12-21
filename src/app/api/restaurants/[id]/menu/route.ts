import { getMenu } from "@/lib/commerce";
import { userRoute } from "@/lib/http";

export const GET = userRoute<{ id: string }>(async ({ db, user, params }) => Response.json(await getMenu(db, user, params.id)));

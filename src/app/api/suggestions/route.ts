import { suggestDishes } from "@/lib/commerce";
import { daypart } from "@/lib/genie/prompt";
import { userRoute } from "@/lib/http";

export const GET = userRoute(async ({ db, user }) => Response.json({ suggestions: await suggestDishes(db, user, daypart()) }));

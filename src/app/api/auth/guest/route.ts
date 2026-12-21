import { createEvalUser, evalProfileSchema, issueToken, rateLimit } from "@/lib/auth";
import { clientIp, publicRoute, setSession } from "@/lib/http";

/** "Try it without an account": a fresh throwaway user with the brief's example profile. */
export const POST = publicRoute(async (req, db) => {
  await rateLimit(db, `guest:${clientIp(req)}`, 30, 3600);
  const { user } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400 }));
  await setSession(await issueToken(db, user.id, "session"));
  return Response.json({ ok: true }, { status: 201 });
});

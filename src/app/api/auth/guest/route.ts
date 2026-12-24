import { createEvalUser, evalProfileSchema, GUEST_NAME, issueToken, rateLimit } from "@/lib/auth";
import { clientIp, publicRoute, setSession } from "@/lib/http";

/** Ordering without an account: a fresh throwaway user with the profile picked on the home page. */
export const POST = publicRoute(async (req, db) => {
  await rateLimit(db, `guest:${clientIp(req)}`, 30, 3600);
  const { user } = await createEvalUser(db, evalProfileSchema.parse(await req.json()), GUEST_NAME);
  await setSession(await issueToken(db, user.id, "session"));
  return Response.json({ ok: true }, { status: 201 });
});

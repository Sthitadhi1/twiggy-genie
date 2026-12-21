import { createEvalUser, evalProfileSchema, rateLimit } from "@/lib/auth";
import { clientIp, publicRoute } from "@/lib/http";

/** The brief's contract: creates a fresh user with this profile and returns its MCP bearer token. */
export const POST = publicRoute(async (req, db) => {
  await rateLimit(db, `eval:${clientIp(req)}`, 500, 3600);
  const { token } = await createEvalUser(db, evalProfileSchema.parse(await req.json()));
  return Response.json({ token });
});

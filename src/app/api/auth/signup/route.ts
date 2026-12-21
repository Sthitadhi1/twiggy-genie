import { issueToken, rateLimit, signUp, signupSchema } from "@/lib/auth";
import { clientIp, publicRoute, setSession } from "@/lib/http";

export const POST = publicRoute(async (req, db) => {
  await rateLimit(db, `signup:${clientIp(req)}`, 20, 3600);
  const user = await signUp(db, signupSchema.parse(await req.json()));
  await setSession(await issueToken(db, user.id, "session"));
  return Response.json({ ok: true }, { status: 201 });
});

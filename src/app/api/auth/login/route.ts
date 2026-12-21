import { z } from "zod";
import { issueToken, logIn, rateLimit } from "@/lib/auth";
import { clientIp, publicRoute, setSession } from "@/lib/http";

const schema = z.object({ email: z.string().max(200), password: z.string().max(200) });

export const POST = publicRoute(async (req, db) => {
  const { email, password } = schema.parse(await req.json());
  await rateLimit(db, `login:${clientIp(req)}`, 60, 900);
  await rateLimit(db, `login:${email.trim().toLowerCase()}`, 20, 900);
  const user = await logIn(db, email, password);
  await setSession(await issueToken(db, user.id, "session"));
  return Response.json({ ok: true });
});

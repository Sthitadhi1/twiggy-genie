import { z } from "zod";
import { issueToken, logInThrottled } from "@/lib/auth";
import { clientIp, publicRoute, setSession } from "@/lib/http";

const schema = z.object({ email: z.string().max(200), password: z.string().max(200) });

export const POST = publicRoute(async (req, db) => {
  const { email, password } = schema.parse(await req.json());
  const user = await logInThrottled(db, email, password, clientIp(req));
  await setSession(await issueToken(db, user.id, "session"));
  return Response.json({ ok: true });
});

import { cookies } from "next/headers";
import { revokeToken } from "@/lib/auth";
import { publicRoute, SESSION_COOKIE } from "@/lib/http";

export const POST = publicRoute(async (_req, db) => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await revokeToken(db, token);
  jar.delete(SESSION_COOKIE);
  return Response.json({ ok: true });
});

import { claimSchema, claimAccount, rateLimit } from "@/lib/auth";
import { clientIp, sessionRoute } from "@/lib/http";

/** Turns a guest into a real account. Their profile, cart, chat and orders stay as they are. */
export const POST = sessionRoute(async ({ req, db, user }) => {
  await rateLimit(db, `signup:${clientIp(req)}`, 20, 3600);
  await claimAccount(db, user, claimSchema.parse(await req.json()));
  return Response.json({ ok: true });
});

import { rateLimit } from "@/lib/auth";
import { createGroupLink } from "@/lib/group";
import { userRoute } from "@/lib/http";

export const POST = userRoute(async ({ req, db, user }) => {
  await rateLimit(db, `group:${user.id}`, 30, 3600);
  return Response.json({ path: `/g/${await createGroupLink(db, user)}`, origin: new URL(req.url).origin }, { status: 201 });
});

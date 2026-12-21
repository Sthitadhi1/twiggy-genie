import { issueToken, rateLimit } from "@/lib/auth";
import { userRoute } from "@/lib/http";

/** Shown once. Only its hash is stored. */
export const POST = userRoute(async ({ db, user }) => {
  await rateLimit(db, `mcp-token:${user.id}`, 20, 3600);
  return Response.json({ token: await issueToken(db, user.id, "mcp") }, { status: 201 });
});

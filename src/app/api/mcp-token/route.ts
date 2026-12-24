import { issueToken, rateLimit, revokeMcpTokens } from "@/lib/auth";
import { sessionRoute } from "@/lib/http";

/** Shown once. Only its hash is stored. */
export const POST = sessionRoute(async ({ db, user }) => {
  await rateLimit(db, `mcp-token:${user.id}`, 20, 3600);
  return Response.json({ token: await issueToken(db, user.id, "mcp") }, { status: 201 });
});

export const DELETE = sessionRoute(async ({ db, user }) => {
  await revokeMcpTokens(db, user);
  return Response.json({ ok: true });
});

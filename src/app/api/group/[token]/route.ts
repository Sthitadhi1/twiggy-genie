import { rateLimit } from "@/lib/auth";
import { addAsFriend, groupAddSchema, viewGroup } from "@/lib/group";
import { clientIp, publicRoute } from "@/lib/http";

const tokenOf = (req: Request) => new URL(req.url).pathname.split("/").at(-1)!; // tokens need no decoding

export const GET = publicRoute(async (req, db) => Response.json(await viewGroup(db, tokenOf(req))));

export const POST = publicRoute(async (req, db) => {
  await rateLimit(db, `group-add:${clientIp(req)}`, 60, 600);
  return Response.json(await addAsFriend(db, tokenOf(req), groupAddSchema.parse(await req.json())));
});

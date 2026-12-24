import { profileSchema, updateProfile } from "@/lib/auth";
import type { User } from "@/lib/commerce";
import { sessionRoute, userRoute } from "@/lib/http";

const publicProfile = ({ passwordHash: _hash, ...rest }: User) => rest;

export const GET = userRoute(async ({ user }) => Response.json(publicProfile(user)));

export const PUT = sessionRoute(async ({ req, db, user }) =>
  Response.json(publicProfile(await updateProfile(db, user, profileSchema.parse(await req.json())))));

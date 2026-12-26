import { cookies } from "next/headers";
import { ZodError } from "zod";
import { SESSION_DAYS, userForToken } from "./auth";
import type { User } from "./commerce";
import { getDb, type Db } from "./db";
import { CommerceError, ERROR_STATUS, isBadText, logProblem } from "./core/errors";

export const SESSION_COOKIE = "twiggy_session";

export const setSession = async (token: string) =>
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_DAYS * 86_400,
  });

export async function currentUser(db: Db): Promise<User | null> {
  return userForToken(db, (await cookies()).get(SESSION_COOKIE)?.value, "session");
}

export const bearer = (req: Request) => req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];

export const clientIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

function errorResponse(e: unknown): Response {
  if (e instanceof CommerceError)
    return Response.json({ error: { code: e.code, message: e.message } }, { status: ERROR_STATUS[e.code] });
  if (e instanceof ZodError || e instanceof SyntaxError) {
    const issue = e instanceof ZodError ? e.issues[0] : undefined;
    const message = issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "The body must be valid JSON.";
    return Response.json({ error: { code: "INVALID_INPUT", message } }, { status: 400 });
  }
  if (isBadText(e)) return Response.json({ error: { code: "INVALID_INPUT", message: "The text contains characters that can't be stored." } }, { status: 400 });
  logProblem("Request failed", e);
  return Response.json({ error: { code: "INTERNAL", message: "Something went wrong. Try again." } }, { status: 500 });
}

/** For routes anyone may call. */
export const publicRoute = (handler: (req: Request, db: Db) => Promise<Response>) => async (req: Request) => {
  try {
    return await handler(req, await getDb());
  } catch (e) {
    return errorResponse(e);
  }
};

type UserHandler<P> = (args: { req: Request; db: Db; user: User; params: P }) => Promise<Response>;

/** For the person only. An assistant's token can order food, but not change allergies or the address, or make more tokens. */
export const sessionRoute = <P = Record<string, never>>(handler: UserHandler<P>) =>
  userRoute<P>(async (args) => {
    if (bearer(args.req)) throw new CommerceError("UNAUTHORIZED", "Log in to the Twiggy app to do this. An assistant's token can't.");
    return handler(args);
  });

/** For routes that need a signed-in user, by session cookie or by MCP bearer token. */
export const userRoute = <P = Record<string, never>>(handler: UserHandler<P>) => async (req: Request, ctx: { params: Promise<P> }) => {
  try {
    const db = await getDb();
    const token = bearer(req);
    const user = token ? await userForToken(db, token, "mcp") : await currentUser(db);
    if (!user) throw new CommerceError("UNAUTHORIZED", "Log in first.");
    return await handler({ req, db, user, params: await ctx.params });
  } catch (e) {
    return errorResponse(e);
  }
};

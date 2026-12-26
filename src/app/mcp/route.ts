import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userForToken } from "@/lib/auth";
import { logProblem } from "@/lib/core/errors";
import { getDb } from "@/lib/db";
import { bearer } from "@/lib/http";
import { createMcpServer } from "@/lib/mcp";

const CORS = {
  "Access-Control-Allow-Origin": "*", // safe: auth is a bearer header, never a cookie
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
  "Access-Control-Expose-Headers": "mcp-session-id, www-authenticate",
};

const rpcError = (status: number, code: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers: { ...CORS, ...headers } });

/**
 * The SDK insists on both types by name, but curl and simple clients accept anything, or don't say. Built from
 * scratch, because Next's request object can't be copied by the Request constructor.
 */
async function withAccept(req: Request): Promise<Request> {
  const headers = new Headers(req.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(req.url, { method: "POST", headers, body: await req.text() });
}

/** Stateless Streamable HTTP: every request carries its own token, so any instance can answer it. */
export async function POST(req: Request) {
  try {
    const db = await getDb();
    const user = await userForToken(db, bearer(req), "mcp");
    if (!user)
      return rpcError(401, -32001, "Missing or invalid bearer token. See the README for how to get one.", {
        "WWW-Authenticate": 'Bearer realm="twiggy"',
      });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await createMcpServer(db, user).connect(transport);
    const res = await transport.handleRequest(await withAccept(req));
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    logProblem("MCP request failed", e);
    return rpcError(500, -32603, "Something went wrong. Try again.");
  }
}

// There are no server-initiated messages and no sessions to close.
const notAllowed = () => rpcError(405, -32000, "Method not allowed. Use POST.", { Allow: "POST, OPTIONS" });
export { notAllowed as DELETE, notAllowed as GET };
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });

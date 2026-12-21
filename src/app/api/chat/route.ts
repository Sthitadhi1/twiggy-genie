import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { rateLimit } from "@/lib/auth";
import { runTurn } from "@/lib/genie/agent";
import { userRoute } from "@/lib/http";

export const maxDuration = 120;

const schema = z.object({ chatId: z.string().regex(/^[\w-]{8,64}$/), text: z.string().trim().min(1).max(1000) });

/** The server keeps the history, so a client can't forge an earlier turn. */
export const POST = userRoute(async ({ req, db, user }) => {
  const { chatId, text } = schema.parse(await req.json());
  await rateLimit(db, `chat:${user.id}`, 40, 600);
  const { stream } = await runTurn({ db, user, chatId, text });
  return createUIMessageStreamResponse({ stream });
});

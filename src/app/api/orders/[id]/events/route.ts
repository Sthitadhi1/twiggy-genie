import { trackOrder } from "@/lib/commerce";
import { isFinal } from "@/lib/core/lifecycle";
import { userRoute } from "@/lib/http";

export const maxDuration = 300;
const POLL_MS = 2000;
// Ends before the platform would cut the stream. EventSource then reconnects by itself.
const STREAM_MS = 280_000;

/** Server-sent events: one message each time the order's status changes. */
export const GET = userRoute<{ id: string }>(async ({ req, db, user, params }) => {
  const first = await trackOrder(db, user, params.id); // a 404 is still possible before streaming starts
  const encoder = new TextEncoder();
  const endAt = Date.now() + STREAM_MS;

  const stream = new ReadableStream({
    async start(controller) {
      let sent = "";
      try {
        for (let order = first; ; order = await trackOrder(db, user, params.id)) {
          if (order.status !== sent) {
            sent = order.status;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
          }
          if (isFinal(order.status) || req.signal.aborted || Date.now() > endAt) break;
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
        controller.close();
      } catch (e) {
        if (!req.signal.aborted) controller.error(e);
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
});

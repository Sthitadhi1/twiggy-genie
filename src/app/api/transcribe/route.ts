import { rateLimit } from "@/lib/auth";
import { CommerceError } from "@/lib/core/errors";
import { transcribe } from "@/lib/genie/transcribe";
import { userRoute } from "@/lib/http";

export const maxDuration = 30;
const MAX_BYTES = 2_000_000; // about a minute, and recordings stop well before that
const TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/m4a", "audio/wav"];

/** The recording is passed on for transcription and never stored. */
export const POST = userRoute(async ({ req, db, user }) => {
  const type = req.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  if (!TYPES.includes(type)) throw new CommerceError("INVALID_INPUT", "Send a short audio recording.");
  await rateLimit(db, `voice:${user.id}`, 30, 600);
  if (Number(req.headers.get("content-length")) > MAX_BYTES) throw new CommerceError("INVALID_INPUT", "That recording is too long."); // before reading it
  const audio = await req.arrayBuffer();
  if (!audio.byteLength || audio.byteLength > MAX_BYTES) throw new CommerceError("INVALID_INPUT", "That recording is empty or too long.");
  return Response.json({ text: await transcribe(audio, type === "audio/mp4" ? "audio/m4a" : type, user.city) });
});

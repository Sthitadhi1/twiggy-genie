import { google } from "@ai-sdk/google";
import { wrapLanguageModel, type LanguageModel } from "ai";
import { CommerceError } from "../core/errors";

export const modelName = () => process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const backupNames = () => (process.env.GEMINI_BACKUP_MODELS ?? "gemini-3.1-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);

/** How many calls a backup answered. The evals report it, so their numbers say which model did the work. */
export const usage = { backupCalls: 0 };

/** The provider's own words, from an error and everything it wraps (the SDK nests a 429 inside a retry error). */
export function errorText(error: unknown, depth = 0): string {
  if (!error || typeof error !== "object" || depth > 4) return String(error ?? "");
  const e = error as { message?: unknown; statusCode?: unknown; responseBody?: unknown; cause?: unknown; lastError?: unknown; errors?: unknown[] };
  return [e.message, e.statusCode, e.responseBody, ...[e.cause, e.lastError, ...(e.errors ?? [])].map((x) => errorText(x, depth + 1))]
    .filter(Boolean).join(" ");
}

/** Overload sometimes shows up as silence. Waiting longer than this loses the user, so a backup takes over. */
const FIRST_WORD_MS = 12_000;

/** Like model.doStream, but gives up if no answer has started in time. */
async function startWithin(name: string, params: StreamParams) {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(new Error("The model is overloaded: no answer in time.")), FIRST_WORD_MS);
  try {
    return await google(name).doStream({ ...params, abortSignal: AbortSignal.any([giveUp.signal, ...(params.abortSignal ? [params.abortSignal] : [])]) });
  } catch (error) {
    throw giveUp.signal.aborted ? giveUp.signal.reason : error;
  } finally {
    clearTimeout(timer);
  }
}
type StreamParams = Parameters<ReturnType<typeof google>["doStream"]>[0];

export const isBusy = (error: unknown) => /quota|rate limit|\b429\b|exhausted|\b503\b|unavailable|overloaded|high demand/i.test(errorText(error));

export const DAILY_LIMIT_MESSAGE = "Genie has used up today's requests with its AI provider. Ordering through the app's API and MCP still works.";
const BUSY_MESSAGE = "Genie is getting a lot of requests right now. Try again in a minute.";

export function friendlyError(error: unknown): string {
  if (/PerDay/i.test(errorText(error))) return DAILY_LIMIT_MESSAGE;
  return isBusy(error) ? BUSY_MESSAGE : "Genie couldn't answer that. Try again.";
}

/**
 * The main model, with backups for when Google is overloaded or a quota runs out. Quotas are per model, so a
 * backup has room when the main one doesn't. Any other error is a real one and isn't retried elsewhere.
 */
export function genieModel(): LanguageModel {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY)
    throw new CommerceError("ASSISTANT_OFFLINE", "Genie isn't set up yet: GOOGLE_GENERATIVE_AI_API_KEY is missing.");
  return wrapLanguageModel({
    model: google(modelName()),
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ params }) => {
        try {
          return await startWithin(modelName(), params);
        } catch (error) {
          if (!isBusy(error)) throw error;
          let reason = error;
          for (const name of backupNames()) {
            try {
              const answer = await startWithin(name, params);
              usage.backupCalls += 1;
              return answer;
            } catch (backupError) {
              if (!/PerDay/i.test(errorText(backupError))) reason = backupError; // busy now beats "done for today"
              console.error(`Backup model ${name} failed`, errorText(backupError).slice(0, 200));
            }
          }
          throw reason;
        }
      },
    },
  });
}

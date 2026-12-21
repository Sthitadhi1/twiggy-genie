import { google, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  convertToModelMessages, createUIMessageStream, dynamicTool, generateId, isStepCount, jsonSchema, pruneMessages, streamText,
  toUIMessageStream, type JSONSchema7, type LanguageModel, type ToolSet, type UIMessage,
} from "ai";
import { and, desc, eq } from "drizzle-orm";
import * as commerce from "../commerce";
import type { CartView, OrderView, User } from "../commerce";
import type { Db } from "../db";
import { chats } from "../db/schema";
import { CommerceError } from "../core/errors";
import { createMcpServer } from "../mcp";
import { systemPrompt } from "./prompt";
import { isPlainYes, mergeLimits, statedLimits, type Limits } from "./understand";

const MAX_STEPS = 10;
const HISTORY = 20;

export type Preview = Awaited<ReturnType<typeof commerce.previewOrder>>;
export type GenieMessage = UIMessage<
  unknown,
  { cart: CartView; preview: Omit<Preview, "confirmation_id" | "next_step"> & { second: boolean }; order: OrderView }
>;

export type ToolCallReport = { name: string; args: Record<string, unknown>; error?: string };
export type TurnReport = {
  text: string;
  toolCalls: ToolCallReport[];
  preview: Preview | null;
  order: OrderView | null;
  usage: { input: number; cached: number; output: number };
};

export const modelName = () => process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

function defaultModel(): LanguageModel {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY)
    throw new CommerceError("ASSISTANT_OFFLINE", "Genie isn't set up yet: GOOGLE_GENERATIVE_AI_API_KEY is missing.");
  return google(modelName());
}

const textOf = (m: UIMessage) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ").trim();

async function loadChat(db: Db, user: User, chatId: string) {
  await db.insert(chats).values({ id: chatId, userId: user.id }).onConflictDoNothing();
  const [chat] = await db.select().from(chats).where(and(eq(chats.id, chatId), eq(chats.userId, user.id)));
  if (!chat) throw new CommerceError("CHAT_NOT_FOUND", "That chat doesn't exist.");
  return chat;
}

/** The chat to reopen when the user comes back. */
export async function latestChat(db: Db, user: User) {
  const [chat] = await db.select({ id: chats.id, messages: chats.messages }).from(chats)
    .where(eq(chats.userId, user.id)).orderBy(desc(chats.updatedAt)).limit(1);
  return chat ? { id: chat.id, messages: chat.messages as GenieMessage[] } : null;
}

/** Genie talks to the same MCP server outside assistants use, only without a network hop. */
async function connectMcp(db: Db, user: User) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "genie", version: "1.0.0" });
  await Promise.all([client.connect(clientSide), createMcpServer(db, user).connect(serverSide)]);
  return client;
}

type ToolOutput = Record<string, unknown> & { error?: { code: string; message: string } };

/**
 * Runs one user message. The model chooses tools and words. This code decides whether an order may go
 * through, applies the limits the user stated, and draws the preview from real data.
 */
export async function runTurn({ db, user, chatId, text, model }: {
  db: Db; user: User; chatId: string; text: string; model?: LanguageModel;
}) {
  const llm = model ?? defaultModel();
  const chat = await loadChat(db, user, chatId);
  const history = chat.messages as GenieMessage[];
  const messages: GenieMessage[] = [...history, { id: generateId(), role: "user", parts: [{ type: "text", text }] }];

  // A preview can be confirmed only by the very next message. Otherwise "yes" may answer something else.
  const pending = chat.pendingConfirmationId;
  const saidYes = isPlainYes(text);
  const mayPlace = saidYes && pending !== null;
  await db.update(chats).set({ pendingConfirmationId: null }).where(eq(chats.id, chatId));

  const lastOrderAt = history.findLastIndex((m) => m.parts.some((p) => p.type === "data-order"));
  const said = messages.map((m) => (m.role === "user" ? statedLimits(textOf(m)) : { avoid_allergens: [] }));
  const now = said.at(-1)!;
  const limits: Limits = {
    ...mergeLimits(said),
    max_total: mergeLimits(said.slice(lastOrderAt + 1)).max_total, // a spending limit covers one order
  };

  const cart = await commerce.viewCart(db, user);
  const [lastOrder] = await commerce.listOrders(db, user);
  const lastReply = history.at(-1);
  const instructions = systemPrompt({
    user, cart, limits, lastOrder: lastOrder ?? null, usual: await commerce.usualDishes(db, user),
    askedLastTurn: lastReply?.role === "assistant" && !lastReply.parts.some((p) => p.type === "data-preview") && textOf(lastReply).endsWith("?"),
    saidYesToPreview: mayPlace,
  });

  const mcp = await connectMcp(db, user);
  const report: TurnReport = { text: "", toolCalls: [], preview: null, order: null, usage: { input: 0, cached: 0, output: 0 } };
  let cartChanged = false;
  let secondPreview = false;
  let nextPending: string | null = null;
  // When the model call fails, the stream ends with a generic "no output" error. Keep the real one to explain it.
  let modelError: unknown;
  const explain = (e: unknown) => friendlyError(modelError ?? e);

  /** Adds the limits the user stated. The model may tighten them, never loosen them. */
  function withLimits(name: string, args: Record<string, unknown>): Record<string, unknown> {
    if (name !== "search_restaurants" && name !== "add_to_cart") return args;
    const out: Record<string, unknown> = { ...args };
    const asked = Array.isArray(args.avoid_allergens) ? (args.avoid_allergens as string[]) : [];
    if (asked.length || limits.avoid_allergens.length) out.avoid_allergens = [...asked, ...limits.avoid_allergens];
    if (limits.diet) out.diet = limits.diet;

    const key = name === "add_to_cart" ? "max_total" : "max_price";
    const wanted = args[key] as number | undefined;
    // The cart remembers its cap, so it is sent only when new. Raising it needs the user's agreement.
    const cap = now.max_total ?? cart.limits.max_total ?? limits.max_total;
    const agreed = saidYes || (wanted !== undefined && text.replace(/,/g, "").includes(String(wanted)));
    if (cap && (wanted === undefined || (wanted > cap && !agreed))) out[key] = cap;
    return out;
  }

  async function execute(name: string, input: Record<string, unknown>, show: (part: ShownPart) => void): Promise<ToolOutput> {
    const placing = name === "place_order";
    // The id comes from the stored preview, never from the model.
    const args = placing ? { confirmation_id: pending } : withLimits(name, input);
    let output: ToolOutput;
    // One yes covers one step: an id issued during this turn has to wait for the next message.
    if (placing && (!mayPlace || nextPending)) {
      output = { error: { code: "NEEDS_USER_YES", message: "The user hasn't confirmed the current preview. Make sure preview_order has run, then stop and ask them to confirm." } };
    } else {
      const res = await mcp.callTool({ name, arguments: args });
      const first = (res.content as { type: string; text?: string }[])[0]?.text ?? "";
      output = (res.structuredContent as ToolOutput | undefined) ?? parseError(first);
    }
    report.toolCalls.push({ name, args, ...(output.error && { error: output.error.code }) });
    if (output.error) return output;

    if (name === "add_to_cart") {
      cartChanged = true;
      show({ type: "data-cart", data: output as unknown as CartView });
      return { ...output, next: "Call preview_order once the cart is complete." };
    }
    if (name === "preview_order") {
      cartChanged = false;
      report.preview = output as unknown as Preview;
      nextPending = report.preview.confirmation_id;
      // The card shows the address. The model doesn't need it, so it isn't sent to the model provider.
      const { delivery_address: _address, confirmation_id: _id, ...rest } = report.preview;
      return { ...rest, next_step: "The app is showing this to the user. Ask them to confirm, then stop." };
    }
    if (name === "place_order") {
      const result = output as unknown as Awaited<ReturnType<typeof commerce.placeOrder>>;
      if (result.order) {
        report.order = result.order;
        show({ type: "data-order", data: result.order });
        show({ type: "data-cart", data: await commerce.viewCart(db, user) });
      } else if (result.second_confirmation) {
        nextPending = result.second_confirmation.confirmation_id;
        secondPreview = true;
      }
      return { placed: result.placed, message: result.placed ? result.message : "Not placed yet. Tell the user the total is above ₹2,000 and ask them to confirm once more, then stop." };
    }
    if (name === "track_order" || name === "cancel_order") {
      const { delivery_address: _address, ...rest } = output;
      if (name === "cancel_order") show({ type: "data-order", data: output as unknown as OrderView });
      return rest;
    }
    return output;
  }

  const { tools: mcpTools } = await mcp.listTools();

  const stream = createUIMessageStream<GenieMessage>({
    originalMessages: messages,
    execute: async ({ writer }) => {
      const show = (part: ShownPart) => writer.write(part);
      let queue: Promise<unknown> = Promise.resolve();
      const tools: ToolSet = Object.fromEntries(mcpTools.map((t) => [t.name, dynamicTool({
        description: t.description,
        inputSchema: jsonSchema(t.inputSchema as JSONSchema7),
        // Models may call tools in parallel. A cart edit and its preview must still run in order.
        execute: (input) => (queue = queue.then(() => execute(t.name, (input ?? {}) as Record<string, unknown>, show))),
      })]));
      const result = streamText({
        model: llm,
        instructions,
        // Old tool results are bulky, and the facts above already carry the state they led to.
        messages: pruneMessages({
          messages: await convertToModelMessages(messages.slice(-HISTORY)),
          reasoning: "before-last-message", toolCalls: "before-last-3-messages", emptyMessages: "remove",
        }),
        tools,
        stopWhen: isStepCount(MAX_STEPS),
        prepareStep: ({ stepNumber }) =>
          mayPlace && stepNumber === 0 ? { toolChoice: { type: "tool", toolName: "place_order" } } : {},
        providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } satisfies GoogleLanguageModelOptions },
        onError: ({ error }) => {
          modelError = error;
          console.error("Genie model error", errorText(error).slice(0, 500));
        },
      });
      writer.merge(toUIMessageStream({ stream: result.stream, sendReasoning: false, sendFinish: false, onError: explain }));
      report.text = await result.text;
      const usage = await result.usage;
      report.usage = {
        input: usage.inputTokens ?? 0, cached: usage.inputTokenDetails.cacheReadTokens ?? 0, output: usage.outputTokens ?? 0,
      };

      // The preview card never depends on the model remembering to ask for one.
      if (cartChanged && (await commerce.viewCart(db, user)).items.length) await execute("preview_order", {}, show);
      if (secondPreview) report.preview = await secondCard(db, user, nextPending!);
      if (report.preview && nextPending) {
        const { confirmation_id: _id, next_step: _next, ...card } = report.preview;
        writer.write({ type: "data-preview", data: { ...card, second: secondPreview } });
      }
    },
    onError: explain,
    onEnd: async ({ messages: all }) => {
      await db.update(chats).set({ messages: all, pendingConfirmationId: nextPending, updatedAt: new Date() }).where(eq(chats.id, chatId));
      await mcp.close();
    },
  });
  return { stream, report };
}

type ShownPart = Parameters<Parameters<Parameters<typeof createUIMessageStream<GenieMessage>>[0]["execute"]>[0]["writer"]["write"]>[0];

function parseError(text: string): ToolOutput {
  try {
    return JSON.parse(text) as ToolOutput;
  } catch {
    return { error: { code: "INVALID_INPUT", message: text } }; // schema errors arrive as plain text
  }
}

/** The card for the second yes: the same cart, under the second confirmation. */
async function secondCard(db: Db, user: User, confirmationId: string): Promise<Preview> {
  const preview = await commerce.previewOrder(db, user);
  const warnings = preview.warnings.filter((w) => !w.includes("confirm twice")); // this is the second time
  return { ...preview, warnings, confirmation_id: confirmationId };
}

/** The provider's own words, from an error and everything it wraps (the SDK nests a 429 inside a retry error). */
function errorText(error: unknown, depth = 0): string {
  if (!error || typeof error !== "object" || depth > 4) return String(error ?? "");
  const e = error as { message?: unknown; statusCode?: unknown; responseBody?: unknown; cause?: unknown; lastError?: unknown; errors?: unknown[] };
  return [e.message, e.statusCode, e.responseBody, ...[e.cause, e.lastError, ...(e.errors ?? [])].map((x) => errorText(x, depth + 1))]
    .filter(Boolean).join(" ");
}

export const DAILY_LIMIT_MESSAGE = "Genie has used up today's requests with its AI provider. Ordering through the app's API and MCP still works.";
export const BUSY_MESSAGE = "Genie is getting a lot of requests right now. Try again in a minute.";

function friendlyError(error: unknown): string {
  const text = errorText(error);
  if (/PerDay/i.test(text)) return DAILY_LIMIT_MESSAGE;
  if (/quota|rate limit|429|exhausted/i.test(text)) return BUSY_MESSAGE;
  return "Genie couldn't answer that. Try again.";
}

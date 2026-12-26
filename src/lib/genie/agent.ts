import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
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
import { carts, chats } from "../db/schema";
import { CommerceError } from "../core/errors";
import { createMcpServer } from "../mcp";
import { errorText, friendlyError, genieModel, isBusy } from "./model";
import { systemPrompt } from "./prompt";
import { mergeLimits, statedLimits, type Limits } from "../core/limits";
import { claimsProfileChange, invitesAnswer, isHesitant, isHinglish, isOrderPhrase, isPlainYes, largestAmount, offersToSpendMore } from "./understand";

const MAX_STEPS = 7;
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

/**
 * Puts limits stated in the chat on a cart that already has dishes in it. Without this, "I'm allergic to dairy"
 * said after the paneer went in would only protect the next dish, and a yes would still order the paneer.
 */
async function limitCart(db: Db, user: User, cart: CartView, limits: Limits, newCap?: number): Promise<CartView> {
  if (!cart.items.length || (!limits.avoid_allergens.length && !limits.diet && !newCap)) return cart;
  // From the stored limits, not the cart view: that one includes the profile, which must stay editable.
  const [stored] = await db.select({ limits: carts.constraints }).from(carts).where(eq(carts.userId, user.id));
  const merged = mergeLimits([{ avoid_allergens: [], ...stored?.limits }, { ...limits, max_total: newCap }]);
  await db.update(carts).set({ constraints: merged }).where(eq(carts.userId, user.id));
  return commerce.viewCart(db, user);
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
  const llm = model ?? genieModel();
  const chat = await loadChat(db, user, chatId);
  const history = chat.messages as GenieMessage[];
  const messages: GenieMessage[] = [...history, { id: generateId(), role: "user", parts: [{ type: "text", text }] }];

  // A bill stays open for a yes until the cart changes, or Genie asks something else that a yes could answer.
  const pending = chat.pendingConfirmationId;
  const saidYes = isPlainYes(text);
  const billWasLast = !!history.at(-1)?.parts.some((p) => p.type === "data-preview");
  const mayPlace = pending !== null && (billWasLast ? saidYes : isOrderPhrase(text));
  await db.update(chats).set({ pendingConfirmationId: null }).where(eq(chats.id, chatId));

  const lastOrderAt = history.findLastIndex((m) => m.parts.some((p) => p.type === "data-order"));
  const said = messages.map((m) => (m.role === "user" ? statedLimits(textOf(m)) : { avoid_allergens: [] }));
  const now = { ...said.at(-1)! };
  const before = await commerce.viewCart(db, user);
  const lastReply = history.at(-1);
  if (saidYes && !mayPlace && lastReply?.role === "assistant") {
    // "That's ₹368, over your ₹300 limit. Go higher?" "Yes." The yes raises the limit to the amount named, no further.
    const cap = before.limits.max_total ?? mergeLimits(said.slice(lastOrderAt + 1)).max_total;
    const named = largestAmount(textOf(lastReply));
    if (cap && named > cap && offersToSpendMore(textOf(lastReply))) now.max_total = named;
  }
  const limits: Limits = {
    ...mergeLimits(said),
    max_total: mergeLimits(said.slice(lastOrderAt + 1)).max_total, // a spending limit covers one order
  };

  const cart = await limitCart(db, user, before, limits, now.max_total);
  const [lastOrder] = await commerce.listOrders(db, user);
  const instructions = systemPrompt({
    user, cart, limits, lastOrder: lastOrder ?? null, usual: await commerce.usualDishes(db, user),
    askedLastTurn: lastReply?.role === "assistant" && !lastReply.parts.some((p) => p.type === "data-preview") && textOf(lastReply).endsWith("?"),
    saidYesToPreview: mayPlace, replyIn: isHinglish(text) ? "Hinglish" : "English",
  });

  const mcp = await connectMcp(db, user);
  const report: TurnReport = { text: "", toolCalls: [], preview: null, order: null, usage: { input: 0, cached: 0, output: 0 } };
  let cartChanged = false;
  let secondPreview = false;
  let needsBill = false;
  let emptySearches = 0;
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
    const agreed = wanted !== undefined && new RegExp(`(?<!\\d)${wanted}(?!\\d)`).test(text.replace(/,/g, ""));
    if (cap && (wanted === undefined || (wanted > cap && !agreed))) out[key] = cap;
    return out;
  }

  async function execute(name: string, input: Record<string, unknown>, show: (part: ShownPart) => void): Promise<ToolOutput> {
    const placing = name === "place_order";
    // The id comes from the stored preview, never from the model.
    const args = placing ? { confirmation_id: pending } : withLimits(name, input);
    if (name === "add_to_cart" && args.quantity === 0) args.mode = "set"; // zero can only mean "take it out"
    let output: ToolOutput;
    if (name === "preview_order" && secondPreview) return { next_step: "The user has to confirm once more. Stop here." }; // a new bill would undo the first yes
    // One yes covers one step: an id issued during this turn has to wait for the next message.
    if (placing && (!mayPlace || nextPending)) {
      output = { error: { code: "NEEDS_USER_YES", message: "The user hasn't confirmed the current preview. Make sure preview_order has run, then stop and ask them to confirm." } };
    } else {
      const res = await mcp.callTool({ name, arguments: args });
      const first = (res.content as { type: string; text?: string }[])[0]?.text ?? "";
      output = (res.structuredContent as ToolOutput | undefined) ?? parseError(first);
    }
    report.toolCalls.push({ name, args, ...(output.error && { error: output.error.code }) });
    // The bill they said yes to is out of date, so a new one has to be shown.
    if (placing && ["CART_CHANGED", "CONFIRMATION_EXPIRED"].includes(output.error?.code ?? "")) cartChanged = true;
    // The user said yes but there was no open bill. Show one, and let code do the talking (see the end of the turn).
    if (output.error?.code === "NEEDS_USER_YES" && saidYes) needsBill = true;
    if (output.error) return output;

    if (name === "search_restaurants" && output.total_restaurants === 0) {
      emptySearches += 1;
      if (emptySearches >= 2) return { ...output, next: "Stop searching. Tell the user it isn't available here, why, and suggest something from cuisines_here." };
    }
    if (name === "add_to_cart") {
      cartChanged = true;
      report.preview = null; // any bill made earlier in this turn no longer matches
      nextPending = null;
      secondPreview = false;
      show({ type: "data-cart", data: await commerce.viewCart(db, user) });
      return { ...output, next: "Once the cart is complete, just reply. The app shows the bill under your message by itself." };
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
      return { placed: result.placed, message: result.message };
    }
    if (name === "track_order" || name === "cancel_order") {
      if (name === "cancel_order") {
        show({ type: "data-order", data: output as unknown as OrderView });
        // Only the outcome. The full order says can_cancel: false, which models read as "couldn't be cancelled".
        return { cancelled: true, message: "The order is cancelled." };
      }
      const { delivery_address: _address, ...rest } = output;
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
        // Models get these moments wrong: they announce success after a "not yet", or say a new order is already on
        // its way. So once the user has said yes, code writes the reply.
        stopWhen: [isStepCount(MAX_STEPS), () => needsBill || secondPreview || report.order !== null],
        prepareStep: ({ stepNumber }) =>
          mayPlace && stepNumber === 0 ? { toolChoice: { type: "tool", toolName: "place_order" } }
            // Offering no tools is stricter than asking the model not to use them: it sometimes does anyway.
            : stepNumber === MAX_STEPS - 1 || emptySearches >= 3 ? { activeTools: [] } : {},
        timeout: { chunkMs: 25_000 },
        maxRetries: 1, // the backup model is the better second chance, and retries can wait a minute each
        providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } satisfies GoogleLanguageModelOptions },
        onError: ({ error }) => {
          modelError = error;
          console.error("Genie model error", errorText(error).slice(0, 500));
        },
      });
      // Overload and quota have their own messages. Anything else, once the tools have worked, deserves an answer
      // instead of an error, so the error is dropped here and code writes the answer below.
      const recoverable = () => report.toolCalls.length > 0 && !isBusy(modelError);
      writer.merge(toUIMessageStream<ToolSet, GenieMessage>({ stream: result.stream, sendReasoning: false, sendFinish: false, onError: explain })
        .pipeThrough(new TransformStream({ transform: (part, out) => { if (part.type !== "error" || !recoverable()) out.enqueue(part); } })));
      try {
        report.text = await result.text;
      } catch (e) {
        if (!recoverable()) throw e;
      }
      const write = (delta: string) => {
        const id = generateId();
        writer.write({ type: "text-start", id });
        writer.write({ type: "text-delta", id, delta });
        writer.write({ type: "text-end", id });
        report.text = `${report.text} ${delta}`.trim();
      };
      if (report.order && !report.text) {
        const { name } = report.order.restaurant;
        write(isHinglish(text)
          ? `Order ho gaya! ${name} abhi accept karega. Neeche live track kar sakte hain.`
          : `Order placed! ${name} should accept it any moment. You can follow it live right here.`);
      }
      const billComing = cartChanged || needsBill || secondPreview || nextPending !== null;
      if (!report.text && !billComing) write("I couldn't work that one out. Try naming a dish or a cuisine, or tell me your budget.");
      if (claimsProfileChange(report.text))
        write(isHinglish(text) ? "Ek baat: main aapki profile badal nahi sakta. Neeche se profile khol kar badal lijiye." : "Correction: I can't change your profile, so it's still the same. You can do it from the button below.");
      const usage = await Promise.resolve(result.usage).catch(() => null);
      report.usage = {
        input: usage?.inputTokens ?? 0, cached: usage?.inputTokenDetails.cacheReadTokens ?? 0, output: usage?.outputTokens ?? 0,
      };

      // The preview card never depends on the model remembering to ask for one.
      if ((cartChanged || (needsBill && !nextPending)) && (await commerce.viewCart(db, user)).items.length) await execute("preview_order", {}, show);
      if (secondPreview) report.preview = await secondCard(db, user, nextPending!);
      if (report.preview && nextPending) {
        const { confirmation_id: _id, next_step: _next, ...card } = report.preview;
        writer.write({ type: "data-preview", data: { ...card, second: secondPreview } });
        const correction = secondPreview && !report.text ? `That comes to ₹${report.preview.total.toLocaleString("en-IN")}, so please confirm once more.`
          : needsBill && !report.text ? "Here's your bill. Say yes and I'll place the order."
          : !report.order && CLAIMS_PLACED.test(report.text) ? "To be clear, it isn't placed yet. Say yes and I'll place it." : "";
        if (correction) write(correction);
      }
    },
    onError: explain,
    onEnd: async ({ messages: all }) => {
      // If the model failed before changing anything, forget the turn: the bill can still be confirmed, and the
      // next message isn't mistaken for a reply to this one.
      const changed = report.toolCalls.some((c) => !c.error && ["add_to_cart", "place_order", "cancel_order"].includes(c.name));
      const undone = modelError !== undefined && !report.text && !changed;
      const stillOpen = pending !== null && !saidYes && !changed && !isHesitant(text) && !invitesAnswer(report.text);
      await db.update(chats)
        .set({ messages: undone ? history : all, pendingConfirmationId: undone ? pending : (nextPending ?? (stillOpen ? pending : null)), updatedAt: new Date() })
        .where(eq(chats.id, chatId));
      await mcp.close();
    },
  });
  return { stream, report };
}

const CLAIMS_PLACED = /\border\b[^.?!]*\b(?:is|has been|was)\s+(?:now\s+)?(?:placed|confirmed)|\b(?:i've|i have|successfully)\s+placed\b|placed successfully|order (?:ho gaya|kar diya|place ho gaya)/i;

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
  const warnings = preview.warnings.map((w) => w.replace(/, so the user must confirm twice/, "")); // this is the second time
  return { ...preview, warnings, confirmation_id: confirmationId };
}

"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from "react";
import type { CartView, OrderView, Suggestion } from "@/lib/commerce";
import type { GenieMessage } from "@/lib/genie/agent";
import { rupees } from "./api";
import { Bill, DishStrip, foundDishes } from "./cards";
import { DishArt } from "./dish-art";
import { OrderTracker } from "./order-tracker";
import { allergenLabel, type Profile } from "./profile-fields";
import { describeTool, STATUS_LABELS, toolFacts } from "./trace";
import { useVoice } from "./use-voice";
import { FIRST_MESSAGE } from "./welcome";

const GREETINGS: Record<string, string> = {
  breakfast: "Nashta time!",
  lunch: "Lunch time!",
  "evening snack": "Chai time!",
  dinner: "Dinner time!",
  "late night": "Midnight bhook?",
};

/** Long enough to read what Genie heard and tap to fix it. */
const CHECK_MS = 2500;
const PLACEHOLDER = { idle: "What do you feel like eating?", listening: "Listening. Stop talking when you're done", writing: "Writing that down" };

export type Send = (message: string) => void;

export function Chat({ id, messages: initial, profile, daypart, suggestions, onCart, onProfile, sendRef }: {
  id: string; messages: GenieMessage[]; profile: Profile; daypart: string; suggestions: Suggestion[];
  onCart: (c: CartView) => void; onProfile: () => void; sendRef: RefObject<Send>;
}) {
  const [text, setText] = useState("");
  const [speakReplies, setSpeakReplies] = useState(false);
  const [checking, setChecking] = useState(false); // a spoken order, shown for a moment before it goes
  const end = useRef<HTMLDivElement>(null);
  const speaking = useRef({ on: false, speak: (_: string) => {} });

  const { messages, sendMessage, status, error, stop } = useChat<GenieMessage>({
    id,
    messages: initial,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      // Only the new message travels. The server holds the history.
      prepareSendMessagesRequest: ({ messages }) => ({
        body: { chatId: id, text: messages.at(-1)!.parts.map((p) => (p.type === "text" ? p.text : "")).join("") },
      }),
    }),
    onData: (part) => {
      if (part.type === "data-cart") onCart(part.data);
    },
    onFinish: ({ message }) => {
      if (speaking.current.on) speaking.current.speak(message.parts.map((p) => (p.type === "text" ? p.text : "")).join(" "));
    },
  });
  const busy = status === "submitted" || status === "streaming";

  const send = useCallback((message: string) => {
    if (message.trim() && !busy) void sendMessage({ text: message.trim() });
  }, [sendMessage, busy]);
  const voice = useVoice(useCallback((heard: string) => { setSpeakReplies(true); setText(heard); setChecking(true); }, []));
  useEffect(() => {
    if (!checking || busy) return;
    const timer = setTimeout(() => { setChecking(false); setText(""); send(text); }, CHECK_MS);
    return () => clearTimeout(timer);
  }, [checking, busy, send, text]);
  useEffect(() => { speaking.current = { on: speakReplies, speak: voice.speak }; }, [speakReplies, voice.speak]);
  useEffect(() => { sendRef.current = send; }, [send, sendRef]);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);
  useEffect(() => {
    // Deferred so a mount that is undone at once (React's development check) doesn't use the message up.
    const timer = setTimeout(() => {
      const first = sessionStorage.getItem(FIRST_MESSAGE);
      sessionStorage.removeItem(FIRST_MESSAGE);
      if (first) void sendMessage({ text: first });
    });
    return () => clearTimeout(timer);
  }, [sendMessage]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setChecking(false);
    send(text);
    setText("");
  }
  const announce = (o: OrderView) => { if (speaking.current.on) voice.speak(`${STATUS_LABELS[o.status]}. ${o.restaurant.name}.`); };

  // The newest bill keeps its button until it's ordered. The server still decides whether it can be used.
  const openBill = messages.findLastIndex((m) => m.parts.some((p) => p.type === "data-preview" || p.type === "data-order"));

  return (
    <main className="chat">
      <div className="messages">
        {messages.length === 0 && (
          <section className="empty">
            <h1>{GREETINGS[daypart] ?? "Bhook lagi?"}</h1>
            <p>
              {profile.allergens.length > 0
                ? `Nothing with ${profile.allergens.map(allergenLabel).join(" or ")} will reach your plate. `
                : ""}
              Pick one, or just say what you want.
            </p>
            <ul className="picks">
              {suggestions.map((s) => (
                <li key={s.dish_id}>
                  <button onClick={() => send(`${s.name} from ${s.restaurant_name}`)}>
                    <DishArt name={s.name} />
                    <b>{s.name}</b>
                    <span>{s.usual ? `Your usual, ${rupees(s.price)}` : `${s.restaurant_name}, ${rupees(s.price)}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {messages.map((m, i) => (
          <Message key={m.id} message={m} active={i === openBill && !busy} live={i === messages.length - 1 && busy}
            onConfirm={() => send("Yes, place the order")} onOrder={announce} onCart={onCart} onProfile={onProfile} />
        ))}
        {status === "submitted" && <p className="thinking" role="status">Genie is on it<i /><i /><i /></p>}
        {error && <p className="error" role="alert">{readError(error)}</p>}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={submit}>
        <input aria-label="Message Genie" placeholder={PLACEHOLDER[voice.state]} maxLength={1000} value={text} readOnly={voice.state !== "idle"}
          onChange={(e) => { setChecking(false); setText(e.target.value); }} onPointerDown={() => setChecking(false)} />
        {voice.supported && (
          <button type="button" className={voice.state === "listening" ? "round live" : "round"} aria-pressed={voice.state === "listening"} style={{ "--level": voice.level } as CSSProperties}
            aria-label={voice.state === "listening" ? "Stop listening" : "Speak your order"} onClick={() => void voice.listen()} disabled={busy || voice.state === "writing"}>
            <svg viewBox="0 0 24 24" aria-hidden><rect x="8.5" y="2" width="7" height="13" rx="3.5" /><path d="M4.5 11.5a7.5 7.5 0 0 0 15 0M12 19v3" /></svg>
          </button>
        )}
        {busy
          ? <button type="button" className="round go" aria-label="Stop" onClick={() => void stop()}><svg viewBox="0 0 24 24" aria-hidden><rect x="7" y="7" width="10" height="10" rx="1.5" /></svg></button>
          : <button className={checking ? "round go sending" : "round go"} aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden><path className="line" d="M12 20V5M5 11.5 12 4.5l7 7" /></svg></button>}
      </form>
      <div className="composer-foot">
        <label><input type="checkbox" checked={speakReplies} onChange={(e) => { setSpeakReplies(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel(); }} /> Read replies aloud</label>
        {checking && <span role="status">Sending what I heard. Tap the text to change it.</span>}
        {voice.error && <span className="error" role="alert">{voice.error}</span>}
        <a href="/credits">Photo credits</a>
      </div>
    </main>
  );
}

function readError(e: Error): string {
  try {
    return JSON.parse(e.message).error.message; // an API refusal arrives as its JSON body
  } catch {
    return e.message || "Genie couldn't answer that. Try again.";
  }
}

function Message({ message, active, live, onConfirm, onOrder, onCart, onProfile }: {
  message: GenieMessage; active: boolean; live: boolean; onConfirm: () => void; onOrder: (o: OrderView) => void; onCart: (c: CartView) => void;
  onProfile: () => void;
}) {
  if (message.role === "user") return <p className="user">{message.parts.map((p) => (p.type === "text" ? p.text : ""))}</p>;
  const tools = message.parts.filter((p) => p.type === "dynamic-tool");
  const cards = message.parts.filter((p) => p.type === "data-preview" || p.type === "data-order");
  const found = !live && !cards.length ? foundDishes(message) : [];
  return (
    <article className="reply">
      {tools.length > 0 && (
        <ol className="steps" aria-label="What Genie did">
          {tools.map((part) => {
            const output = part.state === "output-available" ? (part.output as Record<string, unknown>) : undefined;
            const { did, got, failed } = describeTool(part.toolName, part.input as Record<string, unknown>, output);
            return (
              <li key={part.toolCallId} className={failed ? "failed" : output ? "done" : live ? "running" : ""}>
                <details>
                  <summary>{did}{got && <b>{got}</b>}</summary>
                  <ul>{toolFacts(part.toolName, output).map((fact, i) => <li key={i}>{fact}</li>)}</ul>
                  <details>
                    <summary>Technical details</summary>
                    <pre tabIndex={0}>{JSON.stringify({ tool: part.toolName, input: part.input, output }, null, 2)}</pre>
                  </details>
                </details>
              </li>
            );
          })}
        </ol>
      )}
      {message.parts.map((p, i) => p.type === "text" && p.text && <p key={i} className="text">{p.text}</p>)}
      {/* Genie may not change a profile. That stays with the person, one tap away. */}
      {!live && message.parts.some((p) => p.type === "text" && /\bprofile\b/i.test(p.text)) && <button className="open-profile" onClick={onProfile}>Open your profile</button>}
      {found.length > 0 && <DishStrip dishes={found} onCart={onCart} />}
      {cards.map((p, i) => p.type === "data-preview"
        ? <Bill key={i} bill={p.data} active={active} onConfirm={onConfirm} />
        : p.type === "data-order" && <OrderTracker key={i} initial={p.data} onChange={onOrder} />)}
    </article>
  );
}

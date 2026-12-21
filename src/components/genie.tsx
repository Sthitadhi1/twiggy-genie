"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CartView, OrderView } from "@/lib/commerce";
import type { GenieMessage } from "@/lib/genie/agent";
import { api, messageOf, rupees } from "./api";
import { ConnectDialog, ProfileDialog } from "./dialogs";
import { FoodMark, Spice } from "./food";
import { OrderTracker } from "./order-tracker";
import { allergenLabel, type Profile } from "./profile-fields";
import { describeTool, STATUS_LABELS } from "./trace";
import { useVoice } from "./use-voice";

const STARTERS: Record<string, string[]> = {
  breakfast: ["Idli or dosa under ₹200", "A light breakfast, not spicy", "Aloo paratha for two"],
  lunch: ["A filling thali or curry under ₹300", "Something healthy for lunch", "Kuch spicy, jaldi chahiye"],
  "evening snack": ["Chaat for two", "Something sweet under ₹150", "Chai time snack, jaldi se"],
  dinner: ["Order something spicy under ₹300 that arrives in 30 minutes", "Dinner for two under ₹600", "Halka khana, zyada spicy nahi"],
  "late night": ["What's quickest right now?", "Something sweet under ₹200", "Bhook lagi hai, 250 ke andar kuch"],
};

type Props = { profile: Profile; chatId: string; messages: GenieMessage[]; cart: CartView; daypart: string };

export function Genie(props: Props) {
  const [chat, setChat] = useState({ id: props.chatId, messages: props.messages });
  const [profile, setProfile] = useState(props.profile);
  const [cart, setCart] = useState(props.cart);
  const [dialog, setDialog] = useState<"profile" | "connect" | null>(null);

  return (
    <div className="app">
      <header className="top">
        <p className="brand">Twiggy Genie</p>
        <nav>
          <button className="link" onClick={() => setChat({ id: `chat_${crypto.randomUUID()}`, messages: [] })}>New chat</button>
          <button className="link" onClick={() => setDialog("connect")}>Connect assistant</button>
          <button className="link" onClick={() => setDialog("profile")}>Profile</button>
          <button className="link" onClick={() => void api("/api/auth/logout", "POST").finally(() => window.location.reload())}>Log out</button>
        </nav>
      </header>
      <Chat key={chat.id} {...chat} profile={profile} daypart={props.daypart} onCart={setCart} />
      <CartPanel cart={cart} onCart={setCart} />
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
      {dialog === "profile" && (
        <ProfileDialog profile={profile} onClose={() => setDialog(null)}
          onSaved={(p) => { setProfile(p); void api<CartView>("/api/cart").then(setCart); }} />
      )}
    </div>
  );
}

function Chat({ id, messages: initial, profile, daypart, onCart }: {
  id: string; messages: GenieMessage[]; profile: Profile; daypart: string; onCart: (c: CartView) => void;
}) {
  const [text, setText] = useState("");
  const [speakReplies, setSpeakReplies] = useState(false);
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
    if (message.trim()) void sendMessage({ text: message.trim() });
  }, [sendMessage]);
  const voice = useVoice(useCallback((heard: string) => { setSpeakReplies(true); send(heard); }, [send]));
  speaking.current = { on: speakReplies, speak: voice.speak };

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    send(text);
    setText("");
  }
  const announce = (o: OrderView) => { if (speaking.current.on) voice.speak(`${STATUS_LABELS[o.status]}. ${o.restaurant.name}.`); };

  return (
    <main className="chat">
      <div className="messages">
        {messages.length === 0 && (
          <section className="empty">
            <h1>What are you in the mood for?</h1>
            <p>
              Delivering to {profile.area}, {profile.city}.{" "}
              {profile.allergens.length > 0 && `Nothing with ${profile.allergens.map(allergenLabel).join(" or ")}.`}
            </p>
            <ul>{(STARTERS[daypart] ?? STARTERS.dinner!).map((s) => <li key={s}><button onClick={() => send(s)}>{s}</button></li>)}</ul>
          </section>
        )}
        {messages.map((m, i) => (
          <Message key={m.id} message={m} active={i === messages.length - 1 && !busy} onSay={send} onOrder={announce} />
        ))}
        {status === "submitted" && <p className="thinking" role="status">Genie is looking</p>}
        {error && <p className="error" role="alert">{readError(error)}</p>}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={submit}>
        <input aria-label="Message Genie" placeholder={voice.listening ? "Listening" : "Tell Genie what you want"} maxLength={1000}
          value={voice.listening ? voice.draft : text} readOnly={voice.listening} onChange={(e) => setText(e.target.value)} />
        {voice.supported && (
          <button type="button" className={voice.listening ? "mic live" : "mic"} aria-pressed={voice.listening} onClick={voice.listen} disabled={busy}>
            {voice.listening ? "Stop" : "Speak"}
          </button>
        )}
        {busy ? <button type="button" className="primary" onClick={() => void stop()}>Stop</button> : <button className="primary">Send</button>}
      </form>
      <div className="composer-foot">
        <label><input type="checkbox" checked={speakReplies} onChange={(e) => { setSpeakReplies(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel(); }} /> Read replies aloud</label>
        {voice.error && <span className="error" role="alert">{voice.error}</span>}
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

function Message({ message, active, onSay, onOrder }: {
  message: GenieMessage; active: boolean; onSay: (text: string) => void; onOrder: (o: OrderView) => void;
}) {
  if (message.role === "user") return <p className="user">{message.parts.map((p) => (p.type === "text" ? p.text : ""))}</p>;
  return (
    <article className="reply">
      {message.parts.map((part, i) => {
        if (part.type === "text") return part.text && <p key={i} className="text">{part.text}</p>;
        if (part.type === "data-preview") return <Bill key={i} bill={part.data} active={active} onSay={onSay} />;
        if (part.type === "data-order") return <OrderTracker key={i} initial={part.data} onChange={onOrder} />;
        if (part.type === "dynamic-tool") {
          const output = part.state === "output-available" ? (part.output as Record<string, unknown>) : undefined;
          const { did, got, failed } = describeTool(part.toolName, part.input as Record<string, unknown>, output);
          return (
            <details key={i} className={failed ? "tool failed" : "tool"}>
              <summary><span>{did}</span>{got ? <span className="got">{got}</span> : part.state !== "output-available" && active === false && <span className="got">Working</span>}</summary>
              <pre tabIndex={0}>{JSON.stringify({ tool: part.toolName, input: part.input, output }, null, 2)}</pre>
            </details>
          );
        }
        return null;
      })}
    </article>
  );
}

type BillData = Extract<GenieMessage["parts"][number], { type: "data-preview" }>["data"];

function Bill({ bill, active, onSay }: { bill: BillData; active: boolean; onSay: (text: string) => void }) {
  return (
    <section className="bill" aria-label="Order preview">
      <h3>{bill.restaurant?.name}</h3>
      <Lines items={bill.items} />
      <dl>
        <div className="total"><dt>Total</dt><dd>{rupees(bill.total)}</dd></div>
        <div><dt>Arrives in</dt><dd>about {bill.eta_minutes} min</dd></div>
        <div><dt>Delivered to</dt><dd>{bill.delivery_address}</dd></div>
      </dl>
      {bill.warnings.map((w) => <p key={w} className="warning">{plain(w)}</p>)}
      {active && (
        <div className="choices">
          <button className="primary" onClick={() => onSay("Yes, place the order")}>{bill.second ? `Yes, order for ${rupees(bill.total)}` : "Yes, place the order"}</button>
          <button className="secondary" onClick={() => onSay("Not this one, show me something else")}>Something else</button>
          <button className="secondary" onClick={() => onSay("Keep this, and I want to add something more")}>Add more</button>
        </div>
      )}
    </section>
  );
}

/** Tool warnings address the assistant ("Tell them before ordering"). People get the fact only. */
const plain = (w: string) => w.replace(" Tell them before ordering.", "").replace("the user's", "your").replace("the user must", "you'll be asked to");

function Lines({ items }: { items: CartView["items"] }) {
  return (
    <ul className="lines">
      {items.map((i) => (
        <li key={i.dish_id}><FoodMark type={i.veg_type} /><span>{i.quantity} × {i.name} <Spice level={i.spice_level} /></span><b>{rupees(i.line_total)}</b></li>
      ))}
    </ul>
  );
}

function CartPanel({ cart, onCart }: { cart: CartView; onCart: (c: CartView) => void }) {
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const change = (work: Promise<CartView>) => work.then((c) => { onCart(c); setError(""); }, (e) => setError(messageOf(e)));
  const set = (dish_id: string, quantity: number) => change(api<CartView>("/api/cart", "POST", { dish_id, quantity, mode: "set" }));

  return (
    <aside className={open ? "cart open" : "cart"} aria-label="Cart">
      <button className="cart-handle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{count ? `${count} in cart` : "Cart is empty"}</span>{count > 0 && <b>{rupees(cart.total)}</b>}
      </button>
      <div className="cart-body">
        <h2>{cart.restaurant?.name ?? "Your cart"}</h2>
        {!count && <p>Ask Genie for something and it lands here.</p>}
        <ul>
          {cart.items.map((i) => (
            <li key={i.dish_id}>
              <FoodMark type={i.veg_type} />
              <div><p>{i.name}</p><p className="sub">{rupees(i.unit_price)} each <Spice level={i.spice_level} /></p></div>
              <div className="stepper">
                <button aria-label={`One less ${i.name}`} onClick={() => set(i.dish_id, i.quantity - 1)}>−</button>
                <span>{i.quantity}</span>
                <button aria-label={`One more ${i.name}`} onClick={() => set(i.dish_id, i.quantity + 1)}>+</button>
              </div>
            </li>
          ))}
        </ul>
        {count > 0 && (
          <>
            <p className="cart-total"><span>Total</span><b>{rupees(cart.total)}</b></p>
            <p>Arrives in about {cart.eta_minutes} min.</p>
            {cart.warnings.map((w) => <p key={w} className="warning">{plain(w)}</p>)}
            <button className="link" onClick={() => change(api<CartView>("/api/cart", "DELETE"))}>Empty cart</button>
          </>
        )}
        {(cart.limits.avoid_allergens.length > 0 || cart.limits.max_total) && (
          <p className="limits">
            {cart.limits.avoid_allergens.length > 0 && `Never includes ${cart.limits.avoid_allergens.map(allergenLabel).join(", ")}. `}
            {cart.limits.max_total && `This order stays under ${rupees(cart.limits.max_total)}.`}
          </p>
        )}
        {error && <p className="warning" role="alert">{error}</p>}
      </div>
    </aside>
  );
}

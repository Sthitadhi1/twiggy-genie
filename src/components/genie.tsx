"use client";
import { useRef, useState } from "react";
import type { CartView, Suggestion } from "@/lib/commerce";
import type { GenieMessage } from "@/lib/genie/agent";
import type { ShowcaseDish } from "@/lib/showcase";
import { api } from "./api";
import { CartPanel } from "./cart-panel";
import { Chat, type Send } from "./chat";
import { ConnectDialog, OrdersDialog, ProfileDialog } from "./dialogs";
import type { Profile } from "./profile-fields";

type Props = {
  profile: Profile; chatId: string; messages: GenieMessage[]; cart: CartView; daypart: string; suggestions: Suggestion[]; menu: ShowcaseDish[];
};

export function Genie(props: Props) {
  const [chat, setChat] = useState({ id: props.chatId, messages: props.messages });
  const [profile, setProfile] = useState(props.profile);
  const [cart, setCart] = useState(props.cart);
  const [suggestions, setSuggestions] = useState(props.suggestions);
  const [dialog, setDialog] = useState<"profile" | "connect" | "orders" | null>(null);
  const send = useRef<Send>(() => {});

  return (
    <div className="app">
      <header className="top">
        <p className="brand"><span>Twiggy</span> Genie</p>
        <button className="place" onClick={() => setDialog("profile")}>
          <svg viewBox="0 0 16 20" aria-hidden><path d="M8 0a8 8 0 0 0-8 8c0 5.5 8 12 8 12s8-6.5 8-12a8 8 0 0 0-8-8Zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z" /></svg>
          {profile.area}, {profile.city}
        </button>
        <nav>
          <button className="on-pink" onClick={() => setChat({ id: `chat_${crypto.randomUUID()}`, messages: [] })}>New chat</button>
          <button className="on-pink" onClick={() => setDialog("orders")}>Orders</button>
          <button className="on-pink" onClick={() => setDialog("connect")}>Connect assistant</button>
          <button className="on-pink" onClick={() => setDialog("profile")}>Profile</button>
          <button className="on-pink" onClick={() => void api("/api/auth/logout", "POST").finally(() => window.location.reload())}>Log out</button>
        </nav>
      </header>
      <Chat key={chat.id} {...chat} profile={profile} daypart={props.daypart} suggestions={suggestions} onCart={setCart} onProfile={() => setDialog("profile")} sendRef={send} />
      <CartPanel cart={cart} onCart={setCart} onBill={() => send.current("Show me the bill")} />
      {dialog === "orders" && <OrdersDialog onClose={() => setDialog(null)} onAgain={(message) => { setDialog(null); send.current(message); }} />}
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
      {dialog === "profile" && (
        <ProfileDialog menu={props.menu} onClose={() => setDialog(null)}
          onSaved={(p) => {
            setProfile(p);
            void api<CartView>("/api/cart").then(setCart);
            void api<{ suggestions: Suggestion[] }>("/api/suggestions").then((r) => setSuggestions(r.suggestions));
          }} />
      )}
    </div>
  );
}

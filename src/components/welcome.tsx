"use client";
import { useEffect, useState, type FormEvent } from "react";
import { ALLERGENS, DIETS, type Diet } from "@/lib/core/diet";
import { CITIES } from "@/lib/core/geo";
import type { ShowcaseDish } from "@/lib/showcase";
import { api, messageOf } from "./api";
import { Dialog } from "./dialogs";
import { Thali } from "./dish-art";
import { plateFor } from "./plate";
import { allergenLabel, DIET_LABELS, ProfileFields, readProfile } from "./profile-fields";

/** The first message, typed before there is a session. The chat sends it once the page reloads. */
export const FIRST_MESSAGE = "twiggy-first-message";

const TRY = ["Something spicy under ₹300, in 30 minutes", "Something light and healthy", "Kuch meetha, 150 ke andar"];

const REMEMBER = "twiggy-who";

export function Welcome({ menu }: { menu: ShowcaseDish[] }) {
  const [text, setText] = useState("");
  const [who, setWho] = useState({ diet: "veg" as Diet, city: "Bengaluru", allergen: "peanut" });
  useEffect(() => {
    // Read after mounting, because the server can't see it and both must first draw the same page.
    const timer = setTimeout(() => {
      const last = localStorage.getItem(REMEMBER);
      if (last) setWho(JSON.parse(last));
    });
    return () => clearTimeout(timer);
  }, []);
  function iAm(part: Partial<typeof who>) {
    const next = { ...who, ...part };
    setWho(next);
    localStorage.setItem(REMEMBER, JSON.stringify(next));
  }
  const [dialog, setDialog] = useState<"login" | "signup" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function enter(path: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      await api(path, "POST", body);
      window.location.reload();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  function start(message: string) {
    if (busy) return;
    if (message.trim()) sessionStorage.setItem(FIRST_MESSAGE, message.trim());
    void enter("/api/auth/guest", { diet: who.diet, city: who.city, allergens: who.allergen ? [who.allergen] : [], budget: 500 });
  }
  function submitAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const login = { email: form.get("email"), password: form.get("password") };
    void enter(`/api/auth/${dialog}`, dialog === "login" ? login : { ...login, ...readProfile(form) });
  }

  const plate = plateFor(menu, { ...who, allergens: who.allergen ? [who.allergen] : [] }).dishes;

  return (
    <div className="welcome">
      <header>
        <p className="brand"><span>Twiggy</span> Genie</p>
        <nav>
          <button className="on-pink" onClick={() => { setError(""); setDialog("login"); }}>Log in</button>
          <button className="on-pink solid" onClick={() => { setError(""); setDialog("signup"); }}>Create account</button>
        </nav>
      </header>
      <main>
        <div className="pitch">
          <h1>Bhook lagi?</h1>
          <p className="lead">Say what you feel like. Genie finds it, checks it&apos;s safe for you, and shows you the bill before anything is ordered.</p>
          <form className="ask" onSubmit={(e) => { e.preventDefault(); start(text); }}>
            <input aria-label="What do you want to eat?" placeholder="Something spicy under ₹300" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            <button disabled={busy}>{busy ? "Setting the table" : "Feed me"}</button>
          </form>
          <p className="who">
            I&apos;m{" "}
            <select aria-label="Diet" value={who.diet} onChange={(e) => iAm({ diet: e.target.value as Diet })}>
              {DIETS.map((d) => <option key={d} value={d}>{DIET_LABELS[d].toLowerCase().replace("jain", "Jain")}</option>)}
            </select>
            , in{" "}
            <select aria-label="City" value={who.city} onChange={(e) => iAm({ city: e.target.value })}>
              {CITIES.map((c) => <option key={c}>{c}</option>)}
            </select>
            , allergic to{" "}
            <select aria-label="Allergy" value={who.allergen} onChange={(e) => iAm({ allergen: e.target.value })}>
              <option value="">nothing</option>
              {ALLERGENS.map((a) => <option key={a} value={a}>{allergenLabel(a)}</option>)}
            </select>
          </p>
          {error && !dialog && <p className="error" role="alert">{error}</p>}
          <ul className="try">{TRY.map((t) => <li key={t}><button disabled={busy} onClick={() => start(t)}>{t}</button></li>)}</ul>
        </div>
        <Thali dishes={plate} label={`On the plate for you in ${who.city}: ${plate.map((d) => d.name).join(", ")}`} />
      </main>
      <footer>
        <p>No account needed to try it. Also works inside Claude, Cursor and other assistants that speak MCP, with the same cart. <a href="/credits">Photo credits</a></p>
      </footer>
      {dialog && (
        <Dialog key={dialog} title={dialog === "login" ? "Log in" : "Create account"} onClose={() => setDialog((d) => (d === dialog ? null : d))}>
          <form onSubmit={submitAccount}>
            <label>Email<input name="email" type="email" required autoComplete="email" /></label>
            <label>Password
              <input name="password" type="password" required minLength={dialog === "signup" ? 8 : undefined}
                autoComplete={dialog === "login" ? "current-password" : "new-password"} />
            </label>
            {dialog === "signup" && <ProfileFields />}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary" disabled={busy}>{dialog === "login" ? "Log in" : "Create account"}</button>
          </form>
        </Dialog>
      )}
    </div>
  );
}

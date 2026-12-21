"use client";
import { useState, type FormEvent } from "react";
import { api, messageOf } from "./api";
import { ProfileFields, readProfile } from "./profile-fields";

export function Welcome() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function enter(path: string, body?: unknown) {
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
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const login = { email: form.get("email"), password: form.get("password") };
    void enter(`/api/auth/${mode}`, mode === "login" ? login : { ...login, ...readProfile(form) });
  }

  return (
    <main className="welcome">
      <section className="welcome-pitch">
        <p className="brand">Twiggy Genie</p>
        <h1>Say what you feel like eating.</h1>
        <blockquote>Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I&apos;m vegetarian</blockquote>
        <p>Genie finds it, checks it against your diet and allergies, and shows you the bill. Nothing is ordered until you say yes.</p>
        <p>Already use Claude or Cursor? Connect Twiggy there and order from the same cart.</p>
      </section>
      <section className="welcome-form">
        <form onSubmit={submit} key={mode}>
          <h2>{mode === "login" ? "Log in" : "Create an account"}</h2>
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <label>Password
            <input name="password" type="password" required minLength={mode === "signup" ? 8 : undefined}
              autoComplete={mode === "login" ? "current-password" : "new-password"} />
          </label>
          {mode === "signup" && <ProfileFields />}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{mode === "login" ? "Log in" : "Create account"}</button>
          <button type="button" className="link" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>
            {mode === "login" ? "Create an account instead" : "Log in instead"}
          </button>
        </form>
        <div className="guest">
          <button type="button" className="secondary" disabled={busy} onClick={() => void enter("/api/auth/guest")}>Try it without an account</button>
          <p>You&apos;ll be a vegetarian in Bengaluru with a peanut allergy. You can change that in the profile.</p>
        </div>
      </section>
    </main>
  );
}

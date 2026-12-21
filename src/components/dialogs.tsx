"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, messageOf } from "./api";
import { ProfileFields, readProfile, type Profile } from "./profile-fields";

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <header><h2>{title}</h2><button className="link" onClick={() => ref.current?.close()}>Close</button></header>
      {children}
    </dialog>
  );
}

export function ProfileDialog({ profile, onClose, onSaved }: { profile: Profile; onClose: () => void; onSaved: (p: Profile) => void }) {
  const [error, setError] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      onSaved(await api<Profile>("/api/me", "PUT", readProfile(new FormData(e.currentTarget))));
      onClose();
    } catch (err) {
      setError(messageOf(err));
    }
  }
  return (
    <Dialog title="Your profile" onClose={onClose}>
      <form onSubmit={save}>
        <ProfileFields initial={profile} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Save profile</button>
      </form>
    </Dialog>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const url = `${window.location.origin}/mcp`;
  const snippets = {
    "Claude Desktop": JSON.stringify({
      mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${token}` } } },
    }, null, 2),
    Cursor: JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
  };
  return (
    <Dialog title="Connect your assistant" onClose={onClose}>
      <p>Order from Claude, Cursor or any assistant that supports MCP. It uses your profile and this same cart.</p>
      {!token ? (
        <>
          <p>The token lets an assistant order as you for 60 days, so treat it like a password.</p>
          <button className="primary" onClick={() => api<{ token: string }>("/api/mcp-token", "POST").then((r) => setToken(r.token), (e) => setError(messageOf(e)))}>
            Create a token
          </button>
        </>
      ) : (
        <>
          <p>Copy what you need now. The token won&apos;t be shown again.</p>
          {Object.entries(snippets).map(([app, code]) => (
            <section key={app} className="snippet">
              <header>
                <h3>{app}</h3>
                <button className="link" onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(app), () => setError("Copying is blocked. Select the text instead."))}>
                  {copied === app ? "Copied" : "Copy"}
                </button>
              </header>
              <pre tabIndex={0}>{code}</pre>
            </section>
          ))}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}

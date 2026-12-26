"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { OrderView } from "@/lib/commerce";
import { api, messageOf, rupees } from "./api";
import type { ShowcaseDish } from "@/lib/showcase";
import { DishArt, Thali } from "./dish-art";
import { plateFor } from "./plate";
import { ProfileFields, readProfile, type Profile, type Tastes } from "./profile-fields";
import { STATUS_LABELS } from "./trace";

export function Dialog({ title, className, note, onClose, children }: {
  title: string; className?: string; note?: string; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className={className} onClose={onClose} aria-label={title}>
      <header><h2>{title}</h2>{note !== undefined && <span className="dialog-note" role="status">{note}</span>}<button className="plain" onClick={() => ref.current?.close()}>Close</button></header>
      {children}
    </dialog>
  );
}

type Past = { orders: number; spent: number; favourite?: string };

function pastOf(orders: OrderView[]): Past {
  const kept = orders.filter((o) => o.status !== "CANCELLED");
  const times = new Map<string, number>();
  for (const i of kept.flatMap((o) => o.items)) times.set(i.name, (times.get(i.name) ?? 0) + i.quantity);
  return { orders: kept.length, spent: kept.reduce((sum, o) => sum + o.total, 0), favourite: [...times].sort((x, y) => y[1] - x[1])[0]?.[0] };
}

const SAVE_AFTER_MS = 400;
type SaveState = "" | "Saving" | "Saved";
type OwnProfile = Profile & { guest: boolean };

/** Loads what is saved now, not what was true when the page opened, then keeps every change as it's made. */
export function ProfileDialog({ menu, onClose, onSaved }: { menu: ShowcaseDish[]; onClose: () => void; onSaved: (p: Profile) => void }) {
  const [profile, setProfile] = useState<OwnProfile | null>(null);
  const [tastes, setTastes] = useState<Tastes | null>(null);
  const [past, setPast] = useState<Past | null>(null);
  const [saved, setSaved] = useState<SaveState>("");
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSave = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    api<OwnProfile>("/api/me").then((p) => { setProfile(p); setTastes(p); }, (e) => setError(messageOf(e)));
    api<{ orders: OrderView[] }>("/api/orders").then((r) => setPast(pastOf(r.orders)), () => {});
  }, []);

  async function save() {
    timer.current = null;
    if (!form.current?.checkValidity()) {
      setSaved("");
      return setError("Fill in your street and name to save this.");
    }
    try {
      // Read now, sent in turn, so a slow older save can't land on top of a newer one.
      const changes = readProfile(new FormData(form.current));
      const sending = lastSave.current.then(() => api<Profile>("/api/me", "PUT", changes));
      lastSave.current = sending.catch(() => {});
      onSaved(await sending);
      setError("");
      if (!timer.current) setSaved("Saved");
    } catch (e) {
      setSaved("");
      setError(messageOf(e));
    }
  }
  function edited() {
    setSaved("Saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  }
  function close() {
    const typing = form.current ? String(new FormData(form.current).get("otherAllergen") ?? "").trim() : "";
    if (timer.current || typing) {
      if (timer.current) clearTimeout(timer.current);
      void save(); // closing at once must not lose the last change
    }
    onClose();
  }

  const plate = tastes && plateFor(menu, tastes);
  return (
    <Dialog title="Your plate, your rules" className="profile" onClose={close} note={saved}>
      <aside>
        {plate && (
          <>
            <Thali dishes={plate.dishes} label={`Dishes you could order: ${plate.dishes.map((d) => d.name).join(", ")}`} />
            <p className="reach" aria-live="polite"><strong>{plate.fits}</strong> of {plate.sold} kinds of dish in {tastes.city} suit you</p>
          </>
        )}
        {past && past.orders > 0 && (
          <p>{past.orders === 1 ? "1 order" : `${past.orders} orders`} so far, {rupees(past.spent)} in all.{past.favourite && ` You order ${past.favourite} the most.`}</p>
        )}
      </aside>
      <div className="profile-body">
        {error && <p className="error" role="alert">{error}</p>}
        {profile && (
          <form ref={form} onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <ProfileFields initial={profile} onTastes={setTastes} onEdit={edited} />
          </form>
        )}
        {profile?.guest && <KeepAccount onKept={() => setProfile({ ...profile, guest: false })} />}
      </div>
    </Dialog>
  );
}

/** Guests lose everything when they log out. This gives them a login without starting over. */
function KeepAccount({ onKept }: { onKept: () => void }) {
  const [error, setError] = useState("");
  async function keep(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api("/api/auth/claim", "POST", { email: form.get("email"), password: form.get("password") });
      onKept();
    } catch (err) {
      setError(messageOf(err));
    }
  }
  return (
    <form className="keep" onSubmit={keep}>
      <fieldset>
        <legend>You&apos;re a guest</legend>
        <p>Add a login to keep this profile and your orders after you log out.</p>
        <div className="pair">
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <label>Password<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        </div>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary">Keep my account</button>
    </form>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [revoked, setRevoked] = useState(false);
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
          <p className="disconnect">
            {revoked ? "Every assistant is disconnected." : <button className="plain" onClick={() => api("/api/mcp-token", "DELETE").then(() => setRevoked(true), (e) => setError(messageOf(e)))}>Disconnect all assistants</button>}
          </p>
        </>
      ) : (
        <>
          <p>Copy what you need now. The token won&apos;t be shown again.</p>
          {Object.entries(snippets).map(([app, code]) => (
            <section key={app} className="snippet">
              <header>
                <h3>{app}</h3>
                <button className="plain" onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(app), () => setError("Copying is blocked. Select the text instead."))}>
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

const placedOn = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function OrdersDialog({ onClose, onAgain }: { onClose: () => void; onAgain: (message: string) => void }) {
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api<{ orders: OrderView[] }>("/api/orders").then((r) => setOrders(r.orders), (e) => setError(messageOf(e))); }, []);
  return (
    <Dialog title="Your orders" onClose={onClose}>
      {orders?.length === 0 && <p>No orders yet. Your first one will show up here.</p>}
      <ul className="orders">
        {orders?.map((o) => (
          <li key={o.order_id}>
            <DishArt name={o.items[0]!.name} />
            <div>
              <p><b>{o.restaurant.name}</b></p>
              <p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
              <p className="sub">{STATUS_LABELS[o.status]}, {placedOn(o.history[0]!.at)}, {rupees(o.total)}</p>
            </div>
            <button onClick={() => onAgain(`Order again from ${o.restaurant.name}: ${o.items.map((i) => `${i.quantity} ${i.name}`).join(", ")}`)}>Order again</button>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}

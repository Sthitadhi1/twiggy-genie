# Architecture

```mermaid
flowchart TB
  subgraph clients[Clients]
    ext[Claude, Cursor, Inspector]
    web[Genie web app]
  end
  subgraph app[Next.js on Vercel]
    mcp["/mcp (bearer token)"]
    rest["/api/* (session cookie or bearer token)"]
    agent[Genie agent and its gates]
    server[MCP server: 8 tools]
    core[Commerce layer: every safety rule]
  end
  llm[Gemini]
  db[(Postgres)]
  ext --> mcp --> server
  web -- chat --> agent
  web -- cart, profile, tracking --> rest
  agent <--> llm
  agent -- MCP client, in process --> server
  rest --> core
  server --> core
  core --> db
```

The important line is the one between the two callers and `src/lib/commerce.ts`. REST and MCP are thin, and both go through the same functions. A rule written there holds for Genie, for Claude Desktop and for a hand-written HTTP request.

| Path | Role |
| --- | --- |
| `src/lib/commerce.ts` | Search, cart, confirmation, orders, and every rule about them |
| `src/lib/core/` | Pure rules: diet and allergens, distance and ETA, order timetable, untrusted text |
| `src/lib/mcp.ts` | Tool schemas and descriptions |
| `src/lib/genie/understand.ts` | Parses "yes" and stated limits, without a model |
| `src/lib/genie/agent.ts` | One chat turn: model loop, gates, preview card |
| `src/lib/auth.ts` | Passwords, tokens, profiles, rate limits |
| `scripts/eval.ts` | The evals |

## Data model

```mermaid
erDiagram
  users ||--o{ tokens : has
  users ||--o| carts : has
  users ||--o{ confirmations : has
  users ||--o{ orders : places
  users ||--o{ chats : has
  carts ||--o{ cart_items : holds
  restaurants ||--o{ dishes : sells
  dishes ||--o{ cart_items : "added as"
  restaurants ||--o{ orders : receives
```

- `tokens` stores only SHA-256 hashes, for browser sessions and MCP tokens alike. The two kinds aren't interchangeable.
- `carts` has one row per user, one restaurant, and the limits stated for this order (`avoid_allergens`, `diet`, `max_total`).
- `confirmations` holds a hash of the exact cart and address, an expiry, a `consumed_at` and a step (1 or 2).
- `orders` copies item names and prices, so a menu change can't rewrite history. A unique index on `confirmation_id` backs up the one-confirmation, one-order rule.

**Isolation:** no tool or route takes a user id. The user comes from the token, and every query filters on it. Someone else's order id gets the same "not found" as a made-up one.

## Why the confirmation id lives in code

A prompt can ask a model to wait for a yes. It can't make it wait, and injected text can talk it out of waiting. So `place_order` can't work without an id that only `preview_order` creates. The id is random, belongs to one user, expires in 10 minutes, works once, and is bound to a hash of the cart and address. Change a quantity, a dish or the address, and it's void. All the rules run again when the order is placed, in the same transaction that spends the id.

Above ₹2,000 the first `place_order` spends its id, places nothing, and returns a second one.

An outside assistant could still call preview and place back to back, because the server can't see its conversation. The tool descriptions and the `destructiveHint` annotation tell well-behaved clients to ask. In Genie we do see the conversation, so there are more gates:

- `place_order` runs only if the user's whole message is a plain yes, and it directly follows a preview. "Yes but make it two" is an edit. A "yes" two messages later may answer another question, so it doesn't count.
- The model's `confirmation_id` argument is ignored. The stored one is used.
- One yes covers one step, so the second confirmation can't be spent in the turn that created it.
- The preview card is drawn by code from tool data. If the model changes the cart and forgets to preview, the code previews.

## How Genie decides to ask or act

It acts when the message gives anything to search on, and states its assumptions. It asks one question when nothing narrows the choice, or when the message points at something that isn't there. The model makes that call, helped by facts it would otherwise have to guess: the cart, the user's usual dishes, and whether its last message was already a question. If it was, it must act.

A wrong guess is cheap, because the preview always comes before the order. That is why the balance leans towards acting.

## Guardrails

| Threat | Defence |
| --- | --- |
| Allergen or diet conflict | Filtered out of search, refused by `add_to_cart`, checked again at preview and at placing. Tool arguments can tighten the profile, never loosen it |
| Limits said in chat ("no peanuts, under 300") | Parsed by code and added to every tool call, then stored on the cart. The model can't raise a spending limit unless the user agreed |
| An allergen the menu doesn't label (sesame) | Kept, and matched against dish names. This is weaker than a label, and it's the best this data allows |
| Injected restaurant descriptions | An allow-list: only the plain "… favourites in …, cooked fresh." sentence passes. A block-list would miss the next phrasing |
| Injected "change the address", "pre-approved" | No tool can change an address, and approval is a row in the database |
| Budget | The profile budget is a soft default: it limits search and adds a warning. A limit stated for the order is hard |
| Private data | Genie's prompts leave out the user's name, email and street address |

## Delivery time and the simulator

ETA is prep time plus travel. Travel is the straight-line distance × 1.3 for real roads, at 25 km/h. An order takes the longest prep time in the cart.

There is no background worker. When an order is placed, its whole timetable is stored, and status is read off the clock. It works on serverless, survives restarts, and can't drift. Cancelling is a single conditional `UPDATE`, so it can't race with the kitchen starting. Live tracking is a server-sent event stream that reports each change.

## Trade-offs

- **Genie calls the MCP server in process**, over the SDK's in-memory transport. It is the same server and the same schemas, without a network hop or a token for ourselves.
- **Stateless MCP.** Each request carries its token and any instance can answer. We give up server-initiated messages, which these tools don't need.
- **Search filters in memory.** A city has 500 dishes, so one query plus plain code is fast, and it can count what each rule excluded. With far more data, the filters should move into SQL.
- **`add_to_cart` also edits and removes**, through `mode: "set"`. A separate tool would read better, but the brief fixes the tool list.
- **Bearer tokens instead of OAuth.** The brief's contract needs them. OAuth would let people add Twiggy inside Claude directly, and it's the next thing to build.
- **Old tool results are pruned from the prompt.** They're large, and the state they led to is passed in as facts.

## Known gaps

- Speech recognition uses the browser's engine. In Chrome that sends audio to Google.
- Expired tokens, confirmations and test users are never cleaned up.
- The free Gemini tier may use prompts to improve Google's products. Use a paid key for real users.

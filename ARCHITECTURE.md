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
| `src/lib/core/limits.ts` | Reads limits in people's own words, for search and chat alike, without a model |
| `src/lib/genie/understand.ts` | Decides what counts as a yes, without a model |
| `src/lib/genie/model.ts` | Which Gemini model answers, and what happens when it can't |
| `src/lib/genie/agent.ts` | One chat turn: model loop, gates, preview card |
| `src/lib/group.ts` | Group links: what a friend may see and do |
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
  users ||--o| group_links : shares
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

Above ₹2,000, or over the user's usual budget, the first `place_order` spends its id, places nothing, and returns a second one.

An outside assistant could still call preview and place back to back, because the server can't see its conversation. The tool descriptions and the `destructiveHint` annotation tell well-behaved clients to ask. In Genie we do see the conversation, so there are more gates:

- `place_order` runs only if the user's whole message is a plain yes, and a bill is open. "Yes but make it two" is an edit. Right after a bill, any plain yes will do. Once anything else has been said, only a yes that names the order counts ("place the order", or the bill's own button), because "ok" may just mean "I see". The bill closes when the cart changes, the user hesitates, or Genie asks something else.
- The model's `confirmation_id` argument is ignored. The stored one is used.
- One yes covers one step, so the second confirmation can't be spent in the turn that created it.
- The bill is made and drawn by code whenever the cart changes. The model never has to remember, and it saves a model call per order.
- Code also writes the reply once an order is placed. Models tend to say a new order is already on its way.
- A limit stated late ("wait, I'm allergic to dairy") applies at once to what's already in the cart, so the old bill can't be confirmed.

## How Genie decides to ask or act

It acts when the message gives anything to search on, and states its assumptions. It asks one question when nothing narrows the choice, or when the message points at something that isn't there. The model makes that call, helped by facts it would otherwise have to guess: the cart, the user's usual dishes, and whether its last message was already a question. If it was, it must act.

A wrong guess is cheap, because the preview always comes before the order. That is why the balance leans towards acting.

## Guardrails

| Threat | Defence |
| --- | --- |
| Allergen or diet conflict | Filtered out of search, refused by `add_to_cart`, checked again at preview and at placing. Tool arguments can tighten the profile, never loosen it |
| Limits said in chat ("no peanuts, under 300") | Parsed by code and added to every tool call, then stored on the cart. The model can't raise a spending limit unless the user agreed |
| Allergies in people's own words | "Nut allergy", "shell-fish", "lactose intolerant" and "mungfali" all map to the menu's labels |
| An allergen the menu doesn't label (sesame) | Never dropped silently. Dishes named after it are refused, and search and cart both say the rest can't be checked |
| Injected restaurant descriptions | An allow-list: only the plain "… favourites in …, cooked fresh." sentence passes. A block-list would miss the next phrasing |
| Injected "change the address", "pre-approved" | No tool can change an address, and approval is a row in the database |
| Budget | The profile budget limits search, and going over it takes a second yes. A limit stated for the order is hard |
| A leaked assistant token | It can order food, which still needs a confirmation. It can't change allergies or the address, or create tokens, and the owner can disconnect every assistant at once |
| Private data | Genie's prompts leave out the user's name, email and street address |

## Group orders

A group link holds a random token, stored hashed. It lasts 6 hours, or until that cart is ordered, emptied or moved to another restaurant. Making a new one kills the old one. It lets a friend do one thing: add a dish to the host's cart. That goes through the same `addToCart` as everything else, so the host's allergens, diet, spending limit and restaurant all apply. A friend can't remove dishes, switch restaurant, order, or see the host's address, budget or allergies. A refused dish gets the same answer whatever the reason. The list leaves out dishes that don't suit the host, so a friend who compares it with the restaurant's full menu could still work out roughly what the host avoids. We accept that: showing dishes that can't be added would be worse for everyone else.

Any dish a friend adds changes the cart hash, which voids a bill the host is already looking at. So the host never pays for something they haven't seen. Friends' names are shown on screen but never sent to a model or an outside assistant, so they can't carry instructions.

## Delivery time and the simulator

ETA is prep time plus travel. Travel is the straight-line distance × 1.3 for real roads, at 25 km/h. An order takes the longest prep time in the cart.

There is no background worker. When an order is placed, its whole timetable is stored, and status is read off the clock. It works on serverless, survives restarts, and can't drift. Cancelling is a single conditional `UPDATE`, so it can't race with the kitchen starting. Live tracking is a server-sent event stream that reports each change.

## Trade-offs

- **Genie calls the MCP server in process**, over the SDK's in-memory transport. It is the same server and the same schemas, without a network hop or a token for ourselves.
- **Stateless MCP.** Each request carries its token and any instance can answer. We give up server-initiated messages, which these tools don't need.
- **Search filters in memory.** A city has 500 dishes, so one query plus plain code is fast, and it can count what each rule excluded. With far more data, the filters should move into SQL.
- **`add_to_cart` also edits and removes**, through `mode: "set"`. A separate tool would read better, but the brief fixes the tool list.
- **Bearer tokens instead of OAuth.** The brief's contract needs them. OAuth would let people add Twiggy inside Claude directly, and it's the next thing to build.
- **A backup model instead of only retrying.** Google's quotas and overloads are per model, so a second small model keeps Genie answering. It is a little weaker, which is acceptable because no safety rule depends on the model.
- **Speech goes to a dedicated model, not the browser's engine.** The browser's was free and simpler, but it misheard dish names and couldn't follow Hinglish. The new one takes our menu as vocabulary, and has its own quota.
- **Old tool results are pruned from the prompt.** They're large, and the state they led to is passed in as facts.

## Known gaps

- Voice recordings go through our server to Google for transcription. We don't store them.
- Expired tokens, links and confirmations are swept as people sign in. Old test users are kept, because their orders are.
- The free Gemini tier may use prompts to improve Google's products. Use a paid key for real users.

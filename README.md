# Twiggy Genie

Order food by asking for it, in Twiggy's own chat or from any assistant that speaks MCP.

> "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian."

Three pieces, one Next.js app:

- **Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the supplied dataset.
- **MCP server** at `/mcp`: Streamable HTTP, one bearer token per user, eight typed tools.
- **Genie**: a streaming web chat with visible tool calls, a live cart and live order tracking. It uses the same MCP tools.

The rules that keep an order safe (allergens, diet, closed restaurants, confirmation, the ₹2,000 double check) are code in the commerce layer. No client or model can skip them. [ARCHITECTURE.md](ARCHITECTURE.md) explains how.

**Live app:** _add the URL after deploying_

## Try it

| How | Details |
| --- | --- |
| No account | Press "Try it without an account" |
| Vegetarian, peanut allergy, Bengaluru, budget ₹400 | `veg@twiggy.example` / `twiggy-demo-2026` |
| Non-vegetarian, Hyderabad, budget ₹600 | `nonveg@twiggy.example` / `twiggy-demo-2026` |

The two demo logins are shared, so other reviewers may be using the same cart.

## Get a test token for MCP

```bash
curl -X POST https://YOUR-APP/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Each call creates a fresh user with that profile. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`. The other fields are optional, and the city defaults to Bengaluru. For your own account, use **Connect assistant** in the app.

### Connect a client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://YOUR-APP/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

**Cursor** (`.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "https://YOUR-APP/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

**Claude Desktop** (`claude_desktop_config.json`, through the `mcp-remote` bridge)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://YOUR-APP/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer twg_..." }
    }
  }
}
```

### Tools

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Filters by dish, cuisine, price, rating, delivery time and spice. Diet and allergens always apply. Counts what each rule excluded |
| `get_menu` | A full menu, with `can_order` and `blocked_because` for this user |
| `add_to_cart` | Adds a dish. `mode: "set"` changes the quantity, and 0 removes it |
| `view_cart` | Items, total, delivery time, warnings |
| `preview_order` | Checks everything and returns a `confirmation_id`, valid for 10 minutes and this exact cart |
| `place_order` | Needs that id. Above ₹2,000 it returns a second id instead, for a second yes |
| `track_order` | Status and history |
| `cancel_order` | Until the kitchen starts preparing |

## Run it locally

Needs Node 22 or later. There is no database to install: without `DATABASE_URL` it uses PGlite, an in-process Postgres, and seeds itself.

```bash
npm install
cp .env.example .env    # add your Gemini key
npm run dev             # http://localhost:3000
```

| Variable | Needed | Purpose |
| --- | --- | --- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | For Genie and the evals | Key from [Google AI Studio](https://aistudio.google.com/apikey). The free tier is enough for `gemini-3.5-flash-lite` |
| `DATABASE_URL` | When hosted | Neon Postgres, pooled connection string |
| `GEMINI_MODEL` | No | Defaults to `gemini-3.5-flash-lite` |
| `SIM_SPEED` | No | How much faster than real time orders move. Defaults to 20 |

The API and MCP server work without a Gemini key. Only Genie's chat needs one.

## Deploy to Vercel and Neon

1. Create a Neon project and copy its **pooled** connection string.
2. Create the tables and load the data, once: set `DATABASE_URL` in `.env`, then run `node --env-file=.env --import tsx scripts/db-setup.ts`. It is safe to run again.
3. Import the repo in Vercel, set `DATABASE_URL` and `GOOGLE_GENERATIVE_AI_API_KEY`, and deploy.
4. Turn off Vercel's Deployment Protection for production, or `/mcp` and the live link will ask reviewers to log in.

## Tests

```bash
npm run typecheck
npm test
```

They run against real Postgres semantics (PGlite) with the full dataset, and call the tools through a real MCP client. Genie's gates are tested with a scripted model that misbehaves on purpose: it tries to order without a yes, ignores the user's limits, and raises the budget by itself.

## Evals

```bash
npm run eval                      # all 40 sample intents and 6 multi-turn scenarios
npm run eval -- --only 1,5,S3     # some of them
EVAL_RPM=10 npm run eval          # paces model calls for the free tier's per-minute limit
```

Each run uses a fresh user, the real model, the real MCP tools and an in-memory database. If a preview appears, the script answers "yes" and checks that exactly the previewed order was placed.

How a case is scored:

- **Ground truth comes from the raw dataset**, not from the app. If a dish that fits exists in that city, only a preview of a safe dish passes. If none does, the agent must have searched, must say so, and must not fill the cart with something else.
- Many of the 40 can't be met literally. Some are traps (prawn curry with a shellfish allergy). Others ask for food that city doesn't sell in this dataset: there is no biryani in Delhi or Pune, and there are no desserts in Mumbai or Hyderabad.
- **Constraint violations** are counted separately, from what reached a cart or an order.
- Errors count as failures. Only rate-limit errors are retried.

### Results

From `npm run eval` on 22 Dec 2026 (IST), with `gemini-3.5-flash-lite` on the free tier, `EVAL_RPM=10`:

| Set | Task success | Constraint violations | Avg tool calls | Avg latency | p95 latency | Avg cost |
| --- | --- | --- | --- | --- | --- | --- |
| Sample intents | 40/40 | 0 | 3.0 | 16.2 s | 32.2 s | $0.0057 |
| Multi-turn scenarios | 6/6 | 0 | 4.8 | 25.5 s | 37.0 s | $0.0082 |

Latency, tool calls and cost are per conversation, including the "yes" turn. Latency leaves out time the script spent waiting to stay under the rate limit. Cost is the paid-tier list price ($0.30 in, $2.50 out per million tokens). This run itself was free.

What the 40 cover:

- 17 orders it could fulfil. All were previewed, then placed on "yes", and the order matched the preview.
- 17 it couldn't fulfil: allergen traps, or food that city doesn't sell. It said why each time ("every egg fried rice contains egg", "no Chinese restaurants in Hyderabad") and offered real alternatives without adding them.
- 6 too vague to act on: five "make it two" with an empty cart, and "something nice". It asked one question each time and called no tools.

**Read this before relying on the numbers:**

- This is one run. A model's answers vary between runs, so treat 40/40 as "passes today", not as a guarantee.
- The checks cover what `intents.json` expects, plus English replies, and that an order placed after "yes" matches its preview. They don't check every stated preference. Intent 1's "spicy" and "within 30 minutes" were checked by hand: Kadai Paneer, spice level 3 or 4, about 30 minutes.
- Earlier runs used `gemini-4-hydrogen` (4 of 4) and `gemini-3.8-flash`. Their free tiers allow only 20 requests a day, and a full run needs about 150.

### Eval failures and what changed

**Replying in the wrong language.** In the smoke run on `gemini-3.5-flash-lite`, Genie answered two English requests in Hinglish ("Kya khane ka mann hai…"). The prompt said "reply in the user's language, Hinglish gets Hinglish", and the smaller model read that as permission. It now says: English by default, Hinglish only when the latest message is itself Hindi or Hinglish. The eval also checks every reply to an English intent for Hindi words, so this can't come back unnoticed. In the full run, all 40 English intents got English, and the Hinglish scenario got Hinglish.

**A quota outage counted as agent failures.** The first full run, on `gemini-4-hydrogen`, reported 12 failures in a row, each reading "Genie couldn't answer that". The agent wasn't at fault: Google was refusing requests over the daily quota. Two bugs hid that:

1. When the model call fails, the AI SDK ends the stream with a generic "no output generated" error, which has no cause attached. Genie turned that into its catch-all message, so a live user out of quota got "try again", which can't help.
2. The eval counted those crashes as agent failures, so a quota outage would have shown up as a 0% success rate.

Now Genie keeps the provider's original error from `streamText`'s `onError`, and tells users plainly when the daily limit is spent. The eval stops when the quota runs out and lists those cases as "not run", outside the scores.

## Feature status

| | Requirement | Status |
| --- | --- | --- |
| M1 | Auth and profile | Done |
| M2 | Commerce API | Done |
| M3 | MCP server | Done, checked with MCP Inspector |
| M4 | Genie agent | Done. Passed all 46 eval conversations in one run |
| M5 | Guardrails in code | Done |
| M6 | Evals | Done. 40/40 intents and 6/6 multi-turn scenarios, 0 constraint violations (see Results) |
| G1 | Streaming with a readable tool trace | Done |
| G2 | Preference memory from past orders | Done: `usual` in search results and in Genie's context |
| G3 | Live tracking in the chat | Done, over SSE |
| Bonus | Voice in and out | Built on the browser's speech engines. Input needs a browser with speech recognition, such as Chrome |
| Bonus | Hinglish | Limits and yeses are parsed in code ("300 ke andar", "haan kar do"). Replies depend on the model |
| Bonus | Suggestions by time of day | Done, in IST |
| Bonus | Group orders, weather | Not built |

### Known limits

- `open_hours` is shown but not enforced. The dataset's README makes `is_open` the rule, and enforcing hours would also stop anyone testing at night.
- Prices are menu prices. There are no fees or taxes in the dataset, so none are added.
- Addresses resolve to a delivery area, not to an exact point.
- `/mcp` takes bearer tokens. It has no OAuth flow, so Claude Desktop connects through `mcp-remote`.

## AI usage log

| What | Tool | How it was used |
| --- | --- | --- |
| Design, code, tests, docs | An AI coding assistant | Wrote the first version of the whole project from the brief |
| Genie at runtime | Gemini (`gemini-3.5-flash-lite`) | Chooses tools and wording. It has no authority over safety rules |

_Add your own changes and prompts here as you work._

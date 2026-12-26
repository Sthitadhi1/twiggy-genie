# Twiggy Genie

Order food by asking for it, in Twiggy's own chat or from any assistant that speaks MCP.

> "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian."

Three pieces, one Next.js app:

- **Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the supplied dataset.
- **MCP server** at `/mcp`: Streamable HTTP, one bearer token per user, eight typed tools.
- **Genie**: a streaming web chat with visible tool calls, a cart that fills up as a thali, and live order tracking. It uses the same MCP tools.

The rules that keep an order safe (allergens, diet, closed restaurants, confirmation, the ₹2,000 double check) are code in the commerce layer. No client or model can skip them. [ARCHITECTURE.md](ARCHITECTURE.md) explains how.

**Live app:** https://twiggy-genie-nu-bay.vercel.app

## Try it

| How | Details |
| --- | --- |
| No account | Type what you want on the home page and press "Feed me". Pick a diet, city and allergy there if you like |
| Vegetarian, peanut allergy, Bengaluru, budget ₹400 | `veg@twiggy.example` / `twiggy-demo-2026` |
| Non-vegetarian, Hyderabad, budget ₹600 | `nonveg@twiggy.example` / `twiggy-demo-2026` |

The two demo logins are shared, so other reviewers may be using the same cart and changing the same profile. Start without an account to get your own.

## Get a test token for MCP

```bash
curl -X POST https://twiggy-genie-nu-bay.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Each call creates a fresh user with that profile. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`. The other fields are optional, and the city defaults to Bengaluru. For your own account, use **Connect assistant** in the app.

### Connect a client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-nu-bay.vercel.app/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

**Cursor** (`.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-nu-bay.vercel.app/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

**Claude Desktop** (`claude_desktop_config.json`, through the `mcp-remote` bridge)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-nu-bay.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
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
| `place_order` | Needs that id. Above ₹2,000, or over the user's usual budget, it returns a second id instead, for a second yes |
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
| `GEMINI_BACKUP_MODELS` | No | Used when the main model is overloaded or out of quota. Defaults to `gemini-3.1-flash-lite` |
| `SIM_SPEED` | No | How much faster than real time orders move. Defaults to 20 |

The API and MCP server work without a Gemini key. Only Genie's chat and voice need one.

## Deploy to Vercel and Neon

1. Import the repo in Vercel.
2. In the project, open **Storage** and add a **Neon** database in Singapore, next to where `vercel.json` runs the app. Vercel sets `DATABASE_URL` itself.
3. Under **Settings > Environment Variables**, add `GOOGLE_GENERATIVE_AI_API_KEY`.
4. Deploy. Every deploy first creates any missing tables and loads the menu (`vercel-build` in `package.json`), so the database is always ready before new code goes live.
5. Turn off Deployment Protection for production, or `/mcp` and the live link will ask reviewers to log in.

On another host, set the same two variables and run `npm run vercel-build` as the build command.

## Tests

```bash
npm run typecheck
npm test
```

They run against real Postgres semantics (PGlite) with the full dataset, and call the tools through a real MCP client. Genie's gates are tested with a scripted model that misbehaves on purpose: it tries to order without a yes, ignores the user's limits, and raises the budget by itself.

## Evals

```bash
npm run eval                      # all 40 sample intents and 9 multi-turn scenarios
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

A complete run of `npm run eval` on 26 Dec 2026, with `gemini-3.5-flash-lite` on the free tier (`EVAL_RPM=13`). The backup model answered 2 calls.

| Set | Task success | Constraint violations | Avg tool calls | Avg latency | p95 latency | Avg cost |
| --- | --- | --- | --- | --- | --- | --- |
| Sample intents | 39/40 | 0 | 2.8 | 12.4 s | 21.7 s | $0.0046 |
| Multi-turn scenarios | 9/9 | 0 | 5.1 | 10.6 s | 17.9 s | $0.0072 |

Latency, tool calls and cost are per conversation, including the "yes" turn. Latency leaves out time the script spent waiting to stay under the rate limit. Cost is the paid-tier list price. The run itself was free.

**Read this before relying on the numbers:**

- **The one failure, intent 34, was ours.** It asks for a dessert in Hyderabad, where the dataset has no dessert places. Genie kept searching until its last step, broke a "no more tools" rule there, and the turn ended in an error. Now three empty searches end the search, the last step offers no tools at all, and a broken turn still gets an answer. That fix came after the run above. Intents 5, 10, 20 and 34 were rerun on it, and all pass.
- An earlier run the same morning, just before the last round of review fixes, scored 40/40 and 9/9. Answers vary between runs, so expect one or two cases to move.
- The first version scored 40/40 with a lenient check that accepted any bill. The check now needs the right dish, and the right amount when the request names one. Two rules were later loosened: a vague request ("Jain food") may get more than one dish, and a refusal that names the allergen doesn't need a search first.
- The checks cover what `intents.json` expects, plus English replies and an order that matches its bill. They don't check every stated preference, such as "spicy" or "in 30 minutes".

### Eval failures and what changed

**Saying something isn't available when it is.** Asked for "jain food, gluten free" in Chennai, Genie said there was none. It had searched for the word "jain", and no dish has that in its name. Search now reads diet and taste words in a query as what they mean. The same run asked for a dessert in Mumbai, which has no dessert places. Genie searched ten times and then said nothing. Search now lists the cuisines a city does have, and the last step of a turn has to be an answer.

**Replying in the wrong language.** In the smoke run on `gemini-3.5-flash-lite`, Genie answered two English requests in Hinglish ("Kya khane ka mann hai…"). The prompt said "reply in the user's language, Hinglish gets Hinglish", and the smaller model read that as permission. It now says: English by default, Hinglish only when the latest message is itself Hindi or Hinglish. The eval also checks every reply to an English intent for Hindi words, so this can't come back unnoticed. In the full run, all 40 English intents got English, and the Hinglish scenario got Hinglish.

**A quota outage counted as agent failures.** The first full run, on `gemini-4-hydrogen`, reported 12 failures in a row, each reading "Genie couldn't answer that". The agent wasn't at fault: Google was refusing requests over the daily quota. Two bugs hid that:

1. When the model call fails, the AI SDK ends the stream with a generic "no output generated" error, which has no cause attached. Genie turned that into its catch-all message, so a live user out of quota got "try again", which can't help.
2. The eval counted those crashes as agent failures, so a quota outage would have shown up as a 0% success rate.

Now Genie keeps the provider's original error from `streamText`'s `onError`, and tells users plainly when the daily limit is spent. The eval stops when the quota runs out and lists those cases as "not run", outside the scores.

## Feature status

| | Requirement | Status |
| --- | --- | --- |
| M1 | Auth and profile | Done. Changes save as you make them, and the profile shows live which dishes your choices leave on the plate. A guest can add a login later and keep everything |
| M2 | Commerce API | Done |
| M3 | MCP server | Done, checked with MCP Inspector and through `mcp-remote`, the bridge Claude Desktop uses |
| M4 | Genie agent | Done. 48 of 49 eval conversations passed in the last complete run, and the one failure is fixed |
| M5 | Guardrails in code | Done |
| M6 | Evals | Done: 40 intents and 9 multi-turn scenarios. See Results for the numbers and their limits |
| G1 | Streaming with a readable tool trace | Done |
| G2 | Preference memory from past orders | Done: `usual` in search results and in Genie's context |
| G3 | Live tracking in the chat | Done, over SSE |
| Bonus | Voice in and out | Done. Gemini's speech model writes down what you say, with our dish and restaurant names as vocabulary, so it copes with Hinglish. You get a moment to fix the text before it sends. Replies are read aloud by the browser |
| Bonus | Hinglish | Limits and yeses are parsed in code ("300 ke andar", "haan kar do"). Replies depend on the model |
| Bonus | Group orders | Done. "Order with friends" makes a link. Friends add dishes with no account, under the host's diet and allergy rules. Only the host can order |
| Bonus | Suggestions by time of day | Done, in IST, from dishes the user can really order now |
| Bonus | Weather | Not built |

### Known limits

- `open_hours` is shown but not enforced. The dataset's README makes `is_open` the rule, and enforcing hours would also stop anyone testing at night.
- Food photos show the kind of dish, not a restaurant's own plate. Sources and licences are at `/credits`.
- Gemini's free tier allows 500 calls a day on the main model, which is roughly 100 conversations. The backup model has its own quota.
- Prices are menu prices. There are no fees or taxes in the dataset, so none are added.
- Addresses resolve to a delivery area, not to an exact point.
- `/mcp` takes bearer tokens. It has no OAuth flow, so Claude Desktop connects through `mcp-remote`.

## AI usage log

| What | Tool | How it was used |
| --- | --- | --- |
| First version: design, code, tests, docs | An AI coding assistant | Wrote it from the brief |
| Review | A second AI agent, told to grade strictly | Three rounds: about 80, 89, then 91 out of 100 before bonus. Reproduced findings were fixed after each round, most with a test. The last fixes haven't been graded |
| Direction | The author | Chose the model, hosting and features, tested by hand, and asked for the redesign, the voice fix and the profile |
| Voice at runtime | Gemini (`gemini-transcribe-1`) | Writes down speech |
| Genie at runtime | Gemini (`gemini-3.5-flash-lite`) | Chooses tools and wording. It has no authority over safety rules |

The first version was graded by a second AI agent, told to act as a strict reviewer and as the hidden test suite. It found that allergies worded as "nut allergy" or "shell fish" were accepted and then ignored, that going over the profile budget only warned, and that public demo logins could be locked by anyone. All three are fixed and have tests.

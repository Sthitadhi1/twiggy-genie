Model `gemini-3.5-flash-lite`, 2026-12-26, 49 of 49 conversations in 877 s. The backup model answered 2 calls.

| Set | Task success | Constraint violations | Avg tool calls | Avg latency | p95 latency | Avg cost |
| --- | --- | --- | --- | --- | --- | --- |
| Sample intents | 39/40 | 0 | 2.8 | 12.4 s | 21.7 s | $0.0046 |
| Multi-turn scenarios | 9/9 | 0 | 5.1 | 10.6 s | 17.9 s | $0.0072 |

Latency, tool calls and cost are per conversation, including the "yes" turn. Latency leaves out time the script spent pacing calls to the rate limit. Cost is the paid-tier list price, though these runs used the free tier.

Failures:
- 34 "a dessert under 150": finished without an error; Genie couldn't answer that. Try again.

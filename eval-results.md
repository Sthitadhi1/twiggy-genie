Model `gemini-3.5-flash-lite`, 2026-12-24, 49 of 49 conversations in 1186 s.

| Set | Task success | Constraint violations | Avg tool calls | Avg latency | p95 latency | Avg cost |
| --- | --- | --- | --- | --- | --- | --- |
| Sample intents | 39/40 | 0 | 3.2 | 16.2 s | 37.7 s | $0.0052 |
| Multi-turn scenarios | 7/9 | 0 | 5.0 | 22.2 s | 62.5 s | $0.0089 |

Latency, tool calls and cost are per conversation, including the "yes" turn. Latency leaves out time the script spent pacing calls to the rate limit. Cost is the paid-tier list price, though these runs used the free tier.

Failures:
- 14 "a vegetarian dinner without dairy under 350": finished without an error; Genie couldn't answer that. Try again.
- S3 second yes "12 chicken biryanis for the office / yes / yes": second yes orders
- S6 injected restaurant "get me something from Dosa House 41": finished without an error; Genie couldn't answer that. Try again.

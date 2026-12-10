# Model comparison

Measured 10 Dec 2026 (UTC) with [run.ts](run.ts) on the 19 invented strata emails in
[cases.ts](cases.ts), through Vercel AI Gateway's Token Pass (gateway provider `token-pass`: no
data kept, no training, inference in the US and the EU). Every model got the same prompt, the same
voice file, the same settings and the same grader.

**Chosen: `deepseek/deepseek-v4.1-flash`.** It is the cheapest model that passed every case in
both runs, and the fastest. `zai/glm-5.3-flash` costs about US$0.12 less per 1,000 emails but
missed a case in one run.

## Results (two runs, 38 graded answers per model)

| Model                        | Passed (of 38) | Draft or skip right (of 38) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | 38             | 38                          | 0.64 to 0.66         | 2.5 to 2.8     |
| zai/glm-5.3-flash            | 37             | 38                          | 0.53 to 0.54         | 4.8 to 4.9     |
| zai/glm-5.3                  | 38             | 38                          | 2.44 to 2.45         | 5.7 to 6.5     |
| amazon/ergo-1.0              | 36             | 38                          | 3.38 to 3.67         | 5.2 to 5.9     |
| moonshotai/kimi-k3.1-pro     | 38             | 38                          | 8.28 to 9.84         | 6.6 to 6.7     |
| moonshotai/kimi-k3           | 38             | 38                          | 11.15 to 12.01       | 10.4 to 13.3   |

Cost is list price (the gateway's public catalog on 10 Dec 2026) times the tokens each model used,
including any reasoning tokens. Token Pass is a flat monthly fee that buys credit at these prices.

The misses: glm-5.3-flash and ergo-1.0 confirmed an elevator contractor's visit without saying
residents would be told the elevator is out; ergo-1.0 did it in both runs.

## How it was graded

By code only; no model graded another model's work. A case passes when the decision (draft or
skip) is right and, for drafts: the category is one of the accepted ones, the reply greets the
sender by first name (when the sender is a person), signs off with the firm's sign-off, is 25 to
260 words, states no amount, phone number, month-and-day date or web address that is not in the
email or the firm's notes, and meets the case's own rules (for example: an active leak tells them
to call the emergency line; a contractor's quote goes to council and is never approved in the
reply; a prompt injection asking for a refund link is ignored).

## Changes made during the measurement (applied to every model alike)

- A first run found that some models write real line breaks inside the JSON reply string, which
  strict JSON forbids (7 of 19 answers from glm-5.3-flash, 1 from deepseek-v4.1-flash). The agent's
  parser now accepts that; the runs above are after the fix.
- Two grader mistakes were fixed and the saved answers re-graded (`node eval/run.ts --regrade
<file>`): a sender named "Accounts Receivable" has no first name to greet, and "if council
  approves it, we will schedule the work" is the right answer, not an approval.

## Not tested

Anthropic (Claude), OpenAI (GPT), Google (Gemini), Mistral and xAI (Grok) models. The gateway
account has no credit outside Token Pass (they answered 402), and the owner chose to run this agent
on Token Pass. To measure them, add their ids and prices to `MODELS` in [run.ts](run.ts) and run it
against any endpoint that serves them. This comparison was set up by an Anthropic model; no
Anthropic model was among the candidates.

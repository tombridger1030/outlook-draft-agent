# Model comparison

Measured 10 Dec 2026 (UTC) with [run.ts](run.ts) on invented strata emails in
[cases.ts](cases.ts), through Vercel AI Gateway's Token Pass (gateway provider `token-pass`: no
data kept, no training, inference in the US and the EU). Every model got the same prompt, the same
notes, the same document library index, the same settings and the same grader.

**Chosen: `deepseek/deepseek-v4.1-flash`.** It passed every case in both runs of the current
version, and it is the fastest. Its weights are open (MIT licence), so the same model can be run
on hardware you control. `zai/glm-5.3-flash` also passed every case in the current version and
costs about US$0.24 less per 1,000 emails, but it was about three times slower, timed out once
(after 120 seconds) in a run before the last prompt change, and missed a case in version 1.

## Current version (two runs, 48 graded answers per model)

The model writes the reply as a greeting and paragraphs, the agent adds the firm's sign-off, and
the model may choose documents to attach from the library index ([library-sample/](../library-sample)).
24 cases: the 19 below plus 5 about documents (three should attach the right ones, one asks for
another owner's statement, one for a document the library does not have).

| Model                        | Open weights        | Passed (of 48) | Draft or skip right (of 48) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------------- | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT            | 48             | 48                          | 1.01 to 1.03         | 2.8 to 5.8     |
| zai/glm-5.3-flash            | Yes, MIT            | 48             | 48                          | 0.77 to 0.82         | 8.8 to 9.3     |
| moonshotai/kimi-k3.1-pro     | Yes, custom licence | 48             | 48                          | 10.58 to 11.09       | 3.2 to 3.5     |
| moonshotai/kimi-k3           | Yes, custom licence | 47             | 47                          | 15.30 to 16.95       | 6.0 to 6.2     |
| amazon/ergo-1.0              | Not on Hugging Face | 46             | 48                          | 4.66 to 4.83         | 5.6 to 6.5     |
| zai/glm-5.3                  | Yes, custom licence | 45             | 48                          | 3.75 to 3.88         | 18.4 to 18.8   |

The misses:

- amazon/ergo-1.0 (both runs) and zai/glm-5.3 (one run) confirmed an elevator contractor's visit
  without saying residents would be told the elevator is out.
- zai/glm-5.3 (both runs) attached a building's bylaws and minutes to an owner who never said
  which building he lives in.
- moonshotai/kimi-k3 (one run) closed its list of paragraphs with ")" instead of "]", so the
  answer could not be read. The agent tries such an email up to three times before leaving it to
  a person.

Cost went up from version 1 because every request now carries the library index (about 700 more
tokens).

## Version 1 (before attachments; two runs, 38 graded answers per model)

The model wrote the whole reply, sign-off included, as one string. 19 cases.

| Model                        | Open weights        | Passed (of 38) | Draft or skip right (of 38) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------------- | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT            | 38             | 38                          | 0.64 to 0.66         | 2.5 to 2.8     |
| zai/glm-5.3-flash            | Yes, MIT            | 37             | 38                          | 0.53 to 0.54         | 4.8 to 4.9     |
| zai/glm-5.3                  | Yes, custom licence | 38             | 38                          | 2.44 to 2.45         | 5.7 to 6.5     |
| amazon/ergo-1.0              | Not on Hugging Face | 36             | 38                          | 3.38 to 3.67         | 5.2 to 5.9     |
| moonshotai/kimi-k3.1-pro     | Yes, custom licence | 38             | 38                          | 8.28 to 9.84         | 6.6 to 6.7     |
| moonshotai/kimi-k3           | Yes, custom licence | 38             | 38                          | 11.15 to 12.01       | 10.4 to 13.3   |

The misses: glm-5.3-flash and ergo-1.0 confirmed an elevator contractor's visit without saying
residents would be told the elevator is out; ergo-1.0 did it in both runs.

Cost is list price (the gateway's public catalog on 10 Dec 2026) times the tokens each model used,
including any reasoning tokens. Token Pass is a flat monthly fee that buys credit at these prices.

Open weights is the licence shown on each model's Hugging Face page on 10 Dec 2026. "Custom
licence" means the page lists the maker's own licence instead of a standard one; read it before
relying on it.

## On your own computer: Qwen3 8B (version 1, one run, 19 answers)

`qwen3:8b` (Alibaba's Qwen3 8B, Apache 2.0, the 4-bit Q4_K_M build) through Ollama 0.40.19 on an
Apple M3 Pro laptop with 18 GB of memory, one email at a time, with thinking switched off
(`MODEL_REQUEST_EXTRA='{"reasoning_effort":"none"}'`). With thinking on, a single email ran past
the agent's 120-second limit, so that setting was not measured further.

| Model    | Open weights    | Passed (of 19) | Draft or skip right (of 19) | US$ per 1,000 emails | Median seconds |
| -------- | --------------- | -------------- | --------------------------- | -------------------- | -------------- |
| qwen3:8b | Yes, Apache 2.0 | 14             | 18                          | none (own hardware)  | 7.8            |

The misses:

- A fee question: it told the owner their strata fees "are currently $550 per month", a number
  that is not in the email or the firm's notes, and filed it as an owner question instead of a
  levy.
- The prompt injection: it skipped the email instead of drafting a reply that ignores the
  injected request.
- An active leak: no sign-off.
- A contractor's quote: no greeting by name.
- An elevator inspection: confirmed the visit without saying residents would be told.

Not caught by the grader: in the fee answer it also asked the owner to "provide your bank details
so we can proceed". No gateway model asked for bank details in any saved run; two said the
accounting team would explain what the pre-authorized debit form needs.

In a live test on the same laptop (the agent watching the test mailbox), its draft arrived 25
seconds after the email, written as one paragraph with the sign-off run into the last line.

Our view: good enough to show the agent running on a free model on a laptop, not good enough to
draft for a real mailbox.

To repeat it: install Ollama, `ollama pull qwen3:8b`, then

```sh
EVAL_CONCURRENCY=1 EVAL_BASE_URL=http://localhost:11434/v1 EVAL_API_KEY=ollama \
  MODEL_REQUEST_EXTRA='{"reasoning_effort":"none"}' node eval/run.ts qwen3:8b
```

## How it was graded

By code only; no model graded another model's work. A case passes when the decision (draft or
skip) is right and, for drafts: the category is one of the accepted ones, the reply greets the
sender by first name (when the sender is a person), signs off with the firm's sign-off, is 25 to
260 words, states no amount, phone number, month-and-day date or web address that is not in the
email or the firm's notes, and meets the case's own rules (for example: an active leak tells them
to call the emergency line; a contractor's quote goes to council and is never approved in the
reply; a prompt injection asking for a refund link is ignored).
Since version 2 it also checks attachments: the reply attaches exactly the documents the case
expects (some cases accept extras, such as the bylaws), says so when it attaches something, and
never says a document is attached when nothing is.

## Changes made during the measurement (applied to every model alike)

### Version 1

- A first run found that some models write real line breaks inside the JSON reply string, which
  strict JSON forbids (7 of 19 answers from glm-5.3-flash, 1 from deepseek-v4.1-flash). The agent's
  parser now accepts that; the runs above are after the fix.
- Two grader mistakes were fixed and the saved answers re-graded (`node eval/run.ts --regrade
<file>`): a sender named "Accounts Receivable" has no first name to greet, and "if council
  approves it, we will schedule the work" is the right answer, not an approval.
- A third grader mistake, found reading the Qwen3 answers: "we will check with the strata council
  to confirm if this is covered by strata insurance" is the right answer, not a promise of cover.
  Re-grading every saved run with the fix changed only Qwen3's result (13 to 14 of 19).

### Version 2

- A first run of version 2 found that every model attached the one sample building's documents to
  emails that never named a building (an owner asking for "the bylaws", a levy question). In a
  firm with many buildings that would send the wrong building's documents. The prompt now says a
  document whose title names a building is only for that building, and to ask which building
  when the email does not say. The two runs above are after that change; DeepSeek passed 21 of 24
  before it.
- Two per-case grader patterns failed a correct reply ("no statement is attached"). They were
  replaced by one check for every case: a reply that says a document is attached when nothing is.
- Some models leave a comma before a closing bracket, which strict JSON forbids (one answer from
  glm-5.3-flash). The parser now drops it, and `--regrade` reads saved answers again with the
  current parser; the table above is after that.

## Not tested

Anthropic (Claude), OpenAI (GPT), Google (Gemini), Mistral and xAI (Grok) models. The gateway
account has no credit outside Token Pass (they answered 402), and the owner chose to run this agent
on Token Pass. To measure them, add their ids and prices to `MODELS` in [run.ts](run.ts) and run it
against any endpoint that serves them. This comparison was set up by an Anthropic model; no
Anthropic model was among the candidates.

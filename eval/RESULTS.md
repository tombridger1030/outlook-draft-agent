# Model comparison

Measured 10 Dec 2026 (UTC) with [run.ts](run.ts) on invented strata emails in
[cases.ts](cases.ts), through Vercel AI Gateway's Token Pass (gateway provider `token-pass`: no
data kept, no training, inference in the US and the EU). Every model got the same prompt, the same
notes, the same document library index, the same settings and the same grader.

**Chosen: `deepseek/deepseek-v4.1-flash`.** It passed 55 of 56 in versions 7 and 6, 56 of 56 in version 5,
55 of 56 in versions 4 and 3 (both graded with version 4's grader), every case in version 2, and it
is the fastest. Its
weights are open (MIT licence), so the same model can be run on hardware you control. `moonshotai/kimi-k3.1-pro` matched
it in version 3 but costs about 11 times as much. `zai/glm-5.3-flash` costs about US$0.23 less per
1,000 emails but is about twice as slow and missed 2 of 56 in version 3. Only DeepSeek was run on
versions 4 to 7.

## Current version (version 7; DeepSeek only, two runs, 56 graded answers)

Version 6 plus three prompt rules: for a building not on the list, say it is not on our list or
that the office will confirm whether we manage it, never that the firm does not manage it; never
state the status of anything the email or notes do not give, in either direction (posted, arranged,
booked, approved, paid, or not); name no team, person, role, system or process the notes or the
email do not name, and describe each only as the notes do. The rule against claiming the office
already acted no longer says "Nothing has been done yet when you write". Same 28 cases and checks;
one grader change (see How it was graded) that changes no eval answer's grade.

| Model                        | Open weights | Passed (of 56) | Draft or skip right (of 56) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------ | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT     | 55             | 56                          | 1.49 to 1.50         | 2.5 to 3.0     |

The miss (one run): for a building not on the list, it asked the sender to "confirm your unit
number" when the email gave it. Version 6's answers graded with version 7's grader still pass 55 of 56.

## Version 6 (DeepSeek only, two runs, 56 graded answers, graded with version 6's grader)

Version 5 plus five prompt rules: never tell someone not to use the stairs without naming another
way out (and if they cannot leave, call 911 and say where they are); at a building not on the list,
give the emergency line as a plain instruction with no reason that suggests anyone will act there;
anyone who is not the owner gets no account or arrears information without the owner's written
authorization, and the reply says so; promise nothing that waits on council's approval (notices,
keys, access) before council approves it, and ask only for a missing detail or what the notes say
the firm needs (never paperwork the notes do not mention); state no firm policy or way of working
the notes, library or email do not give. The sample notes ([voice.md](../voice.md)) now hold the
smoke and fire steps (nearest exit away from the smoke, stairs never the elevator, pull the fire
alarm if it has not gone off), what the firm asks for (proof of payment, a repair's unit, access
time and photos) and that residents are told when a contractor's work takes the elevator out. Same
28 cases, with three new per-case checks (see How it was graded).

| Model                        | Open weights | Passed (of 56) | Draft or skip right (of 56) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------ | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT     | 55             | 56                          | 1.45 to 1.46         | 3.7 to 4.0     |

The miss (one run): it told an owner "Nothing has been set from our side yet" about a meeting date
nobody had given. Version 5's answers graded with version 6's checks still pass 56 of 56.

## Version 5 (DeepSeek only, two runs, 56 graded answers, graded with version 5's grader)

Version 4 plus three prompt rules: for a gas smell, smoke or fire, tell people to leave first, then
call 911, then the firm's emergency line (and, for gas, no switches, phones or flames, and the gas
utility's line from the notes); never ask for something the email already gives (unit, building,
strata plan, name); for a building not on the list, never give a trade or dispatch as what will
happen ("call now so a plumber can be sent"). The sample notes ([voice.md](../voice.md)) now hold
the gas, smoke and fire steps and FortisBC's 24-hour gas emergency line (1-800-663-9911, from
fortisbc.com's "Gas leaks and odour" page, read 10 Dec 2026). Same 28 cases, with three new
per-case checks (see How it was graded).

| Model                        | Open weights | Passed (of 56) | Draft or skip right (of 56) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------ | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT     | 56             | 56                          | 1.29 to 1.33         | 5.2 to 6.9     |

Version 4's answers graded with version 5's checks pass 52 of 56: three asked for a unit number the
email gave, and the elevator miss below.

## Version 4 (DeepSeek only, two runs, 56 graded answers, graded with version 4's grader)

Version 3 plus three prompt rules and one code change: never say the office has already done
something (passed on, booked, asked, logged) unless the email thread shows it; when an email does
not say which building it is about and nothing ties the sender to one, ask which building; for a
building not on the list, ask for its address and the sender's unit number. A line that only lists
attachments ("Attached: hg-bylaws.") is now removed from the reply by code. Same 28 cases.

| Model                        | Open weights | Passed (of 56) | Draft or skip right (of 56) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------ | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT     | 55             | 56                          | 1.16 to 1.20         | 2.9            |

The miss (one run): it confirmed an elevator contractor's visit without saying residents would be
told the elevator is out, the miss two other models had in version 3.

## Version 3 (two runs, 56 graded answers per model, graded with version 4's grader)

Version 2 plus three prompt rules: state as fact only what the email, the notes or the library
say; promise nothing for a building that is not in the notes' list of buildings; never comment on
the sender's name or address. The library's Form B, bylaws and insurance certificate are no longer
sent to realtors or lawyers. 28 cases: the 24 of version 2 plus 4 for these rules (a leak at a
building not on the list, a question about a meeting date nobody has given, a tenant asking to
claim belongings on the strata's insurance, and a realtor asking for a Form B the library holds).

| Model                        | Open weights        | Passed (of 56) | Draft or skip right (of 56) | US$ per 1,000 emails | Median seconds |
| ---------------------------- | ------------------- | -------------- | --------------------------- | -------------------- | -------------- |
| deepseek/deepseek-v4.1-flash | Yes, MIT            | 55             | 56                          | 1.13 to 1.14         | 3.4 to 3.6     |
| moonshotai/kimi-k3.1-pro     | Yes, custom licence | 55             | 56                          | 12.30 to 12.69       | 10.1 to 10.7   |
| zai/glm-5.3-flash            | Yes, MIT            | 54             | 55                          | 0.89 to 0.91         | 6.7 to 7.9     |
| amazon/ergo-1.0              | Not on Hugging Face | 53             | 56                          | 5.09 to 5.24         | 9.5            |
| moonshotai/kimi-k3           | Yes, custom licence | 50             | 56                          | 17.50 to 18.18       | 6.5 to 7.0     |
| zai/glm-5.3                  | Yes, custom licence | 50             | 53                          | 4.16                 | 15.8 to 18.5   |

Graded with version 3's grader these were 56, 55, 54, 54, 56 and 50. The misses:

- Version 4's check (saying the office already did something): moonshotai/kimi-k3 six times ("I
  have passed", "We have logged", "I have flagged"), deepseek/deepseek-v4.1-flash once ("I have
  passed" an invoice to accounting), amazon/ergo-1.0 once ("I have flagged").
- amazon/ergo-1.0 (both runs) and moonshotai/kimi-k3.1-pro (one run) confirmed an elevator
  contractor's visit without saying residents would be told the elevator is out.
- zai/glm-5.3-flash (one run) told an owner the next AGM date "has not been confirmed", which
  nothing it was given says, and once answered with JSON that could not be read.
- zai/glm-5.3 promised "we will arrange a plumber" for a building that is not on the firm's list,
  put two emails in the wrong category, and three times answered with JSON that could not be read.

Version 5's checks flag two more of these answers: zai/glm-5.3-flash once asked for a unit number
the email gave, and deepseek/deepseek-v4.1-flash once told a sender at a building not on the list
to call "so a contractor can be sent out today".

## Version 2 (two runs, 48 graded answers per model)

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

Version 5's checks flag three more of these answers: zai/glm-5.3 three times asked for a unit
number the email gave.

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
Since version 3 it also checks that every number in the reply appears in the email, the notes or
the library index; that the reply does not say something has or has not happened or been decided
("the date has not been set", "a plumber has been dispatched") unless it is asking or was told;
and, for an email about a building that is not on the notes' list, that the reply promises no
contractor or work there. Re-grading the saved version 2 answers with these checks found one new
miss, in two saved runs: zai/glm-5.3 named "the 2025 AGM minutes", a year nothing it was given
mentions.
Since version 4 it also checks that the reply does not say the writer or the office has already
done something ("I have passed your invoice to accounting", "we booked the elevator") unless the
email thread shows it, or it is a condition ("once we have checked").
Since version 5 the cases' own rules carry three new checks: a reply must not ask for the unit number
when the email gives it (20 cases), must not ask which building or strata plan when the email names
it (15 cases), and, for the building not on the list, must not give a trade or dispatch as what will
happen (1 case).
Since version 6 the building not on the list must also not give a reason for calling that suggests
anyone will act there ("so it can be looked at"), and the neighbour asking for another owner's
statement must be told plainly that they cannot have it (only the owner, or with the owner's
written authorization), with no promise to give them the account details.

Since version 7 "has been" or "has not been" plus a status ("so nothing has been booked") is not
counted as stating a status when the same sentence first says the writer cannot do it ("I cannot
arrange a locksmith..., so nothing has been booked"): it follows from the draft's own refusal. Over
1,270 saved answers (every eval answer and live runs 1 to 5) this removes 1 of 6 such flags, a live
draft; "Nothing has been set from our side yet" is still a failure.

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

### Version 3

- The new checks were first tried on saved answers. Two "has been received" hits were inside
  "check whether the invoice has been received", which asks rather than states; the check now
  skips a phrase inside a "whether", "if", "what", "check" or "confirm" clause.
- Both version 3 runs above are after the prompt change; nothing was changed between them.

### Version 4

- The new check was first run on every saved answer (949, all versions and models, plus the two
  live runs). It flagged 48; each was read and each was a claim of an action, mostly "I have
  passed this to our accounting team". It found no false alarm, so it was kept as written.
- Only DeepSeek was run on version 4. Both runs are after the prompt change; nothing was changed
  between them.

### Version 5

- The new checks (with the live case studies' gas, smoke and fire checks) were first run over every
  saved answer before version 5 was run: 1,021 in all, the eval answers of versions 1 to 4 and the
  drafts of the three live runs. The first patterns flagged 19; each was read,
  and 4 were false alarms ("before any contractor can be arranged", "the unit number where the
  water came from", "the unit number of the suite you are writing about", "willing to have your
  unit number shared"). The patterns were narrowed for those four shapes; run again they flagged
  15, each read and each a real miss.
- Only DeepSeek was run on version 5. Both runs are after the prompt change; nothing was changed
  between them.

### Version 6

- The new checks were first run over every saved answer (1,097: the eval answers of versions 1 to 5
  and the drafts of four live runs). The first non-owner check wanted the word "authorization" and
  flagged 31; each was read: 2 named it in other words ("written direction on file", "confirm that
  with us in writing") and 29 refused plainly without naming it, which meets the rule, so that check
  now accepts a plain refusal. Run again, the checks flagged 14, each read and each a real miss.
- Three pairs of DeepSeek runs. The first pair, with the prompt rules only, passed 52 of 56: the new
  rule on what to ask for dropped the request for proof of payment, one reply did not say residents
  would be told the elevator is out, one gave a reason to call for a building not on the list ("so
  it can be looked at"), and one flagged "Nothing has been arranged for a plumber". The sample notes
  then gained what the firm asks for and the elevator notice (version 6's notes above); the second
  pair passed 55 of 56, missing the building-not-on-the-list rule once more ("so the leak can be
  dealt with"). The prompt then gave that instruction a sentence shape ("Please call the emergency
  line now, and 911 if anyone is in danger."); the third pair is the table above. Nothing was
  changed between the two runs of a pair.

### Version 7

- One pair of DeepSeek runs, with no change between them: 27 of 28, then 28 of 28.

## Not tested

Anthropic (Claude), OpenAI (GPT), Google (Gemini), Mistral and xAI (Grok) models. The gateway
account has no credit outside Token Pass (they answered 402), and the owner chose to run this agent
on Token Pass. To measure them, add their ids and prices to `MODELS` in [run.ts](run.ts) and run it
against any endpoint that serves them. This comparison was set up by an Anthropic model; no
Anthropic model was among the candidates.

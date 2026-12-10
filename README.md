# Outlook Draft Agent

A small program that watches one Microsoft 365 Outlook mailbox and, for each email that needs an
answer, writes a reply draft into that mailbox's own **Drafts** folder, in your firm's voice. A
person reads the draft, edits it if needed, and presses Send. The agent itself never sends.

It was built for a property management (strata) firm in Vancouver, so its default notes cover
repair requests, owner questions, levies and month-end, and trades. Change `voice.md` and it works
for any office that answers a lot of email.

## What it does and never does

- **Does:** read new email in the Inbox, decide whether it needs a reply, write a reply draft in the
  same conversation (the original stays quoted underneath), and tag the draft with the Outlook
  category **AI draft** so you can find them all.
- **Never:** send, reply, forward, delete or move email. The app is not given Microsoft's
  Mail.Send permission at all, and every request it makes to Microsoft passes one check
  ([src/graph.ts](src/graph.ts)) that refuses anything except reading mail and saving drafts.
- **Skips without asking any AI:** no-reply senders, newsletters and mailing lists, auto-replies,
  meeting invitations, your own email, and conversations you have already answered.
- **Will not draft** a reply that contains a web or email address that is not in your notes or the
  email being answered, so a malicious email cannot plant a stranger's link in front of staff.

## How it works

1. Every 60 seconds it asks Microsoft Graph for new email in the Inbox, logged in as its own app.
2. Simple rules drop mail that needs no reply.
3. For each remaining email, one AI model call decides, sorts it (repair, owner question, levy or
   month-end, trade, other) and writes the reply using your notes in [voice.md](voice.md).
4. Graph's `createReply` saves it in Drafts, threaded with the original.
5. A hidden marker on the original email records that it was handled, so nothing is drafted twice,
   a draft you deleted is not written again, and there is no database to look after.

It is about 1,000 lines of TypeScript with no runtime dependencies, so it is quick to read.

## Set it up

You need: Node 24 or Docker, the Azure CLI (`az`), a Microsoft 365 account that is a **Global
Administrator** (only for step 1), and an API key for an AI model.

1. **Give the agent its own Microsoft app.** Sign in once with `az login --tenant your-firm.onmicrosoft.com`,
   then run:

   ```sh
   bash scripts/setup-microsoft.sh office@your-firm.example
   ```

   This creates an app called "Outlook Draft Agent" with one permission (Mail.ReadWrite, no
   Mail.Send) and saves its login to `~/.config/outlook-draft-agent/env.local` on your computer,
   outside this folder. Nothing secret is printed. To limit the app to that one mailbox (strongly
   recommended for a real office), follow [docs/limit-to-one-mailbox.md](docs/limit-to-one-mailbox.md).

   Then check the Microsoft side, with no AI involved: `npm run check:local` reads the Inbox, saves
   one test reply draft, finds it in Drafts, deletes that one test draft again and confirms Sent
   Items did not change. It prints no email text.

2. **Add the model key.** Create an API key with your model provider, then run
   `bash scripts/save-secret.sh MODEL_API_KEY` and paste it when asked (it is not shown). Set the
   provider and model the same way, or edit the env file: see [env.example](env.example) for every
   setting.

3. **Write your notes.** Edit [voice.md](voice.md): who you are, how you write, what staff may and
   may not promise, your emergency contacts and your sign-off. The agent only states facts that are
   in these notes or in the email.

4. **Try it without writing anything.** `DRY_RUN=true npm run once:local` checks the mailbox once and
   prints what it would draft.

5. **Run it for real.** `npm run start:local` runs it on your computer until you stop it. To keep it
   running all the time, run the Docker image anywhere, or on Fly.io:

   ```sh
   fly launch --no-deploy --copy-config --name your-app-name
   fly secrets import < ~/.config/outlook-draft-agent/env.local
   fly deploy
   fly logs
   ```

## What it costs

- Fly.io: one small machine, about US$2 a month. Any computer that stays on works too.
- The AI model: you pay your provider per email. See [eval/RESULTS.md](eval/RESULTS.md) for what each
  model we measured costs per 1,000 emails and how often it got the answer right.
- Microsoft: nothing extra; it uses the mailbox you already have.

## Open-weight models

The model this repo is set up for, DeepSeek V4.1 Flash, has open weights under the MIT licence:
anyone may download it and run it on hardware they control instead of through a provider.
[eval/RESULTS.md](eval/RESULTS.md) shows which of the other measured models are open too.

To try the agent on a free model on your own computer, so the email text goes to no AI provider:

1. Install [Ollama](https://ollama.com) and run `ollama pull qwen3:8b` (a 5.2 GB download).
2. Stop any other copy of the agent that watches the same mailbox, then run:

   ```sh
   MODEL_BASE_URL=http://localhost:11434/v1 MODEL_API_KEY=ollama MODEL_NAME=qwen3:8b \
     MODEL_REQUEST_EXTRA='{"reasoning_effort":"none"}' npm run start:local
   ```

   Settings given on the command line win over the env file, so nothing else changes.

A model this small is much weaker. On our test emails Qwen3 8B passed 14 of 19: it once invented a
monthly fee and once wrote "please provide your bank details" to an owner. Use it to see the agent
work, not to draft for a real mailbox.

## Privacy

The agent keeps no copy of any email. It reads an email, sends its text to the AI provider you
chose to write the reply, and saves the draft in your own mailbox. With a model on your own
computer, the text goes to no AI provider at all. Logs record what it did (drafted, skipped and
why) but never the email's text or subject.

## For developers

```sh
npm install      # only the TypeScript checker, for development
npm test         # unit tests, no network
npm run typecheck
EVAL_BASE_URL=https://openrouter.ai/api/v1 EVAL_API_KEY=... npm run eval   # model comparison
```

The code is in [src/](src): `graph.ts` (the only door to Microsoft, with its refusals),
`mailbox.ts` (reading and drafting), `triage.ts` (the no-AI rules), `model.ts` (the prompt and the
model call), `agent.ts` (one pass over the Inbox) and `main.ts` (settings and the loop).

## License

MIT, see [LICENSE](LICENSE).

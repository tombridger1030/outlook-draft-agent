# Outlook Draft Agent

A small program that watches one Microsoft 365 Outlook mailbox and, for each email that needs an
answer, writes a reply draft into that mailbox's own **Drafts** folder, in your firm's voice. A
person reads the draft, edits it if needed, and presses Send. The agent itself never sends.

It was built for a property management (strata) firm in Vancouver, so its default notes cover
repair requests, owner questions, levies and month-end, and trades. Change `voice.md` and it works
for any office that answers a lot of email.

## What it does and never does

- **Does:** read new email in the Inbox, decide whether it needs a reply, write a reply draft in the
  same conversation (the original stays quoted underneath), attach documents from your document
  library when the email needs them, and tag the draft with the Outlook category **AI draft** so
  you can find them all.
- **Never:** send, reply, forward, delete or move email. The app is not given Microsoft's
  Mail.Send permission at all, and every request it makes to Microsoft passes one check
  ([src/graph.ts](src/graph.ts)) that refuses anything except reading mail, saving drafts and
  adding files to them.
- **Skips without asking any AI:** no-reply senders, newsletters and mailing lists, auto-replies,
  meeting invitations, your own email, and conversations you have already answered.
- **Will not draft** a reply that contains a web or email address that is not in your notes or the
  email being answered, so a malicious email cannot plant a stranger's link in front of staff.

## How it works

1. Every 60 seconds it asks Microsoft Graph for new email in the Inbox, logged in as its own app.
2. Simple rules drop mail that needs no reply.
3. For each remaining email, one AI model call decides, sorts it (repair, owner question, levy or
   month-end, trade, other), writes the reply's paragraphs using your notes in [voice.md](voice.md),
   and picks any documents to attach from your library's index.
4. The agent lays the reply out itself (greeting, paragraphs, then your sign-off word for word), so
   drafts look the same whichever model wrote them. Graph's `createReply` saves it in Drafts,
   threaded with the original, and the chosen files are added to it.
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

3. **Write your notes.** Copy [voice.md](voice.md) to a file outside this folder and set
   `VOICE_FILE` to it (or put the whole text in `VOICE_NOTES`, which on Fly.io is a secret): who
   you are, how you write, what staff may and may not promise, your emergency contacts, a
   "Buildings we manage" list, and a "Sign-off" heading whose text ends every draft exactly. The
   agent only states facts that are in these notes, the email or the library index, never says
   the office has already done something the thread does not show, asks which building when an
   email does not say, and promises nothing for a building that is not on the list (it asks for
   the address and unit number instead). Set `TIME_ZONE` (for example `Pacific Standard Time`) so the
   quoted original shows your local time.

   Optionally add a **document library** (see below) and set `LIBRARY_DIR` to it.

4. **Try it without writing anything.** `DRY_RUN=true npm run once:local` checks the mailbox once and
   prints what it would draft.

5. **Run it for real.** `npm run start:local` runs it on your computer until you stop it. To keep it
   running all the time, run the Docker image anywhere, or on Fly.io:

   ```sh
   fly launch --no-deploy --copy-config --name your-app-name
   fly secrets import < ~/.config/outlook-draft-agent/env.local
   fly secrets set VOICE_NOTES="$(cat ~/.config/outlook-draft-agent/your-notes.md)" \
     TIME_ZONE="Pacific Standard Time" LIBRARY_DIR=/app/library-sample
   fly deploy
   fly logs
   ```

   The first log line says which notes, how many library documents and which time zone it uses.

## Document library

When an email asks for a document (bylaws, minutes, an insurance certificate, a Form B, a move-in
form), the agent can attach it. It never decides from a rule per document: the model reads the
email and the library's index, a short title and note for each document, including who may
receive it, and picks at most three. If nothing fits, the draft says the office will follow up and
attaches nothing. A person still checks every draft before it is sent.

The library is a plain folder with an `index.json`; [library-sample/](library-sample) is an
example made of SAMPLE documents for an invented building, based on public BC sources (the
Strata Property Act's standard bylaws and the regulation's Form B and Form K). Rebuild its PDFs
with `node scripts/make-sample-library.ts`.

Why a folder: it needs no permission beyond the Mail.ReadWrite the agent already has (adding a
file to a draft is part of that), and the model only ever sees the index, never the files. The
alternatives were left out for now: a SharePoint library needs the agent's app to be granted
Sites.Selected for that one site, and a folder of emails in the same mailbox would need no new
permission but is unusual to maintain. Only put documents in the library that the notes in its
index say who may receive.

A document about one owner's unit (an account statement, a Form B) gets `"checkOwner": true` in
the index. The agent attaches it on the strength of what the email says, since it cannot check
who owns a unit, so a draft that attaches one gets a second Outlook category, `AI draft: check
owner` (setting `OWNER_CHECK_CATEGORY`), telling the reviewer to check the sender owns the unit
before sending. It is a category rather than a line in the draft because a line would go out with
the reply unless the reviewer deleted it: Outlook has no built-in way to drop text from a draft
when it is sent. In the sample, a realtor, notary or lawyer never gets a Form B, bylaws or the
insurance certificate attached: the index sends them to the firm's ordering process in the notes.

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
model call), `text.ts` (laying out the reply), `library.ts` (the document library), `agent.ts`
(one pass over the Inbox) and `main.ts` (settings and the loop).

`scripts/case-studies.ts` collects a live test run: you send case emails to a test mailbox, it
finds each draft, grades it with the eval's checks and writes one page with the email, the draft,
its attachments, its categories and the time it took. `scripts/case-senders.ts` sends those
emails, each from its sender's own shared mailbox in the test tenant (shared mailboxes need no
licence), through a separate test app that Exchange's RBAC for Applications lets send only as
those mailboxes. `send --only <case id>` sends one case first, as a check. The agent's own app
never gets Mail.Send.

## License

MIT, see [LICENSE](LICENSE).

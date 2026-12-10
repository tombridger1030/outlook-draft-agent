import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxEmail } from "../src/mailbox.ts";
import {
  BadAnswer,
  decide,
  dropTrailingCommas,
  type Firm,
  parseDecision,
  requestExtra,
  systemPrompt,
} from "../src/model.ts";

test("requestExtra accepts an object or nothing, and refuses anything else", () => {
  assert.deepEqual(requestExtra(undefined), {});
  assert.deepEqual(requestExtra("  "), {});
  assert.deepEqual(
    requestExtra('{"providerOptions":{"gateway":{"only":["token-pass"]}}}'),
    {
      providerOptions: { gateway: { only: ["token-pass"] } },
    },
  );
  assert.equal(requestExtra("[1]"), null);
  assert.equal(requestExtra("null"), null);
  assert.equal(requestExtra("{not json"), null);
});

test("extra request fields are sent but never replace the model or the messages", async () => {
  let sent: Record<string, unknown> = {};
  await decide(
    {
      baseUrl: "https://models.example/v1",
      apiKey: "k",
      model: "real-model",
      extraBody: {
        providerOptions: { gateway: { only: ["token-pass"] } },
        model: "other",
        messages: [],
      },
      fetch: async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return Response.json({
          choices: [
            {
              message: {
                content:
                  '{"decision":"skip","category":"other","reason":"x","reply":""}',
              },
            },
          ],
        });
      },
    },
    { voice: "", library: [] },
    {
      id: "AAk=",
      conversationId: "C1",
      receivedAt: "2026-12-09T20:00:00Z",
      subject: "s",
      from: null,
      to: [],
      cc: [],
      text: "t",
      headers: {},
      isDraft: false,
      kind: "message",
      handled: null,
    },
  );
  assert.deepEqual(sent.providerOptions, { gateway: { only: ["token-pass"] } });
  assert.equal(sent.model, "real-model");
  assert.equal(Array.isArray(sent.messages) && sent.messages.length, 2);
});
const EM_DASH = String.fromCharCode(0x2014);
const firm: Firm = {
  voice:
    "# Notes\n\nBe kind.\n\n## Sign-off\n\nKind regards,\n\nThe Team\nExample Strata\n",
  library: [
    { id: "bylaws", title: "Bylaws", about: "Fine for anyone." },
    { id: "form-k", title: "Form K", about: "For new tenants." },
  ],
};

test("parseDecision assembles greeting, paragraphs and the firm's sign-off, even inside a code fence", () => {
  const decision = parseDecision(
    `\`\`\`json\n{"decision":"draft","category":"repair","reason":"leak","greeting":"Hi Sam","paragraphs":["We are on it ${EM_DASH} today.","Please send a photo."],"attachments":[]}\n\`\`\``,
    firm,
  );
  assert.deepEqual(decision, {
    kind: "draft",
    category: "repair",
    reason: "leak",
    reply:
      "Hi Sam,\n\nWe are on it, today.\n\nPlease send a photo.\n\nKind regards,\n\nThe Team\nExample Strata",
    attachments: [],
  });
});

test("parseDecision gives a one-paragraph answer its layout back", () => {
  // What Qwen3 8B wrote on the laptop: greeting, body and sign-off in one run.
  const decision = parseDecision(
    '{"decision":"draft","category":"repair","reason":"gate","reply":"Hello Tom, We understand the gate is stuck open. Please confirm a time. Kind regards, Property Management Team Example Strata Management"}',
    firm,
  );
  assert.equal(decision.kind, "draft");
  assert.equal(
    decision.kind === "draft" && decision.reply,
    "Hello Tom,\n\nWe understand the gate is stuck open. Please confirm a time.\n\nKind regards,\n\nThe Team\nExample Strata",
  );
});

test("parseDecision keeps library documents the model chose, once each", () => {
  const decision = parseDecision(
    '{"decision":"draft","category":"owner_question","reason":"bylaws","greeting":"Hi Ana,","paragraphs":["The bylaws are attached."],"attachments":["bylaws"," bylaws"]}',
    firm,
  );
  assert.deepEqual(decision.kind === "draft" && decision.attachments, [
    "bylaws",
  ]);
});

test("parseDecision refuses documents that are not in the library, or too many", () => {
  assert.throws(
    () =>
      parseDecision(
        '{"decision":"draft","category":"other","reason":"x","paragraphs":["Attached."],"attachments":["secret-minutes"]}',
        firm,
      ),
    BadAnswer,
  );
  assert.throws(
    () =>
      parseDecision(
        '{"decision":"draft","category":"other","reason":"x","paragraphs":["Attached."],"attachments":["bylaws","form-k","x","y"]}',
        {
          ...firm,
          library: ["bylaws", "form-k", "x", "y"].map((id) => ({
            id,
            title: id,
            about: "",
          })),
        },
      ),
    BadAnswer,
  );
});

test("parseDecision reads a skip and maps unknown categories to other", () => {
  assert.deepEqual(
    parseDecision(
      '{"decision":"skip","category":"newsletter","reason":"ad","paragraphs":[]}',
      firm,
    ),
    {
      kind: "skip",
      category: "other",
      reason: "ad",
    },
  );
});

test("parseDecision accepts real line breaks inside strings", () => {
  const answer =
    '{"decision": "draft", "category": "repair", "reason": "leak", "greeting": "Hi Priya,", "paragraphs": ["Please call.\nNow \\"please\\"."]}';
  assert.equal(
    (
      parseDecision(answer, { ...firm, voice: "no sign-off here" }) as {
        reply: string;
      }
    ).reply,
    'Hi Priya,\n\nPlease call.\nNow "please".',
  );
});

test("parseDecision refuses answers it cannot use", () => {
  assert.throws(
    () => parseDecision("Sure! Here is the reply.", firm),
    BadAnswer,
  );
  assert.throws(
    () =>
      parseDecision(
        '{"decision":"draft","category":"repair","paragraphs":[""]}',
        firm,
      ),
    BadAnswer,
  );
  assert.throws(() => parseDecision('{"decision":"maybe"}', firm), BadAnswer);
  assert.throws(() => parseDecision("{not json}", firm), BadAnswer);
});

test("the prompt lists the library and says the sign-off is added by the agent", () => {
  const prompt = systemPrompt(firm);
  assert.match(prompt, /- bylaws: Bylaws\. Fine for anyone\./u);
  assert.match(prompt, /sign-off is added after your last paragraph/u);
  const bare = systemPrompt({ voice: "notes", library: [] });
  assert.match(bare, /There is no document library/u);
  assert.match(bare, /End the last paragraph with the sign-off/u);
});

const email: InboxEmail = {
  id: "AAk=",
  conversationId: "C1",
  receivedAt: "2026-12-09T20:00:00Z",
  subject: "Leak",
  from: { name: "Sam", address: "sam@gmail.com" },
  to: [],
  cc: [],
  text: "Help",
  headers: {},
  isDraft: false,
  kind: "message",
  handled: null,
};

test("decide sends the voice and the email, and an outage is not a BadAnswer", async () => {
  let sent: unknown = null;
  const ok = await decide(
    {
      baseUrl: "https://models.example/v1/",
      apiKey: "k",
      model: "m",
      fetch: async (url, init) => {
        assert.equal(String(url), "https://models.example/v1/chat/completions");
        sent = JSON.parse(String(init?.body));
        return Response.json({
          choices: [
            {
              message: {
                content:
                  '{"decision":"skip","category":"other","reason":"x","reply":""}',
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      },
    },
    { voice: "VOICE NOTES", library: [] },
    email,
  );
  assert.deepEqual(ok.usage, { inputTokens: 10, outputTokens: 5 });
  assert.match(JSON.stringify(sent), /VOICE NOTES/u);
  assert.match(JSON.stringify(sent), /<email>\\nHelp\\n<\/email>/u);

  const down = decide(
    {
      baseUrl: "https://m.example",
      apiKey: "k",
      model: "m",
      fetch: async () => new Response("", { status: 503 }),
    },
    { voice: "", library: [] },
    email,
  );
  await assert.rejects(
    down,
    (error) => error instanceof Error && !(error instanceof BadAnswer),
  );
  const refused = decide(
    {
      baseUrl: "https://m.example",
      apiKey: "k",
      model: "m",
      fetch: async () => new Response("{}", { status: 400 }),
    },
    { voice: "", library: [] },
    email,
  );
  await assert.rejects(refused, BadAnswer);
});

test("a trailing comma before ] or } is dropped, but never one inside a string", () => {
  assert.equal(
    dropTrailingCommas('{"a":["x", ],"b":1,}'),
    '{"a":["x" ],"b":1}',
  );
  assert.equal(dropTrailingCommas('{"a":"one, ]"}'), '{"a":"one, ]"}');
  const answer =
    '{"decision":"draft","category":"trade","reason":"q","greeting":"Hello Mike,","paragraphs":["Thanks for the quote.", ],"attachments":[]}';
  assert.equal(parseDecision(answer, firm).kind, "draft");
});

test("the prompt holds the rules on unsupported facts, other buildings and the sender's identity", () => {
  const prompt = systemPrompt({ voice: "## Sign-off\n\nThanks", library: [] });
  assert.match(
    prompt,
    /State as fact only what the email, the firm's notes or the document library say/u,
  );
  assert.match(prompt, /building that is not on that list, promise nothing/u);
  assert.match(prompt, /the building's address and the sender's unit number/u);
  assert.match(
    prompt,
    /Never say that you or the office have already done something/u,
  );
  assert.match(prompt, /ask which building or strata plan it is about/u);
  assert.match(prompt, /Never ask for something the email already gives/u);
  assert.match(
    prompt,
    /leave the area now and get others out, then to call 911 from a safe place, and only then/u,
  );
  assert.match(
    prompt,
    /as a plain instruction to call it now, in a sentence that ends there/u,
  );
  assert.match(
    prompt,
    /Never tell someone not to use the stairs, or to avoid an exit, without naming another way out/u,
  );
  assert.match(
    prompt,
    /Anyone who is not the owner of a unit .* only with the owner's written authorization/u,
  );
  assert.match(
    prompt,
    /Promise nothing that depends on council's approval before council approves it/u,
  );
  assert.match(prompt, /Never ask for paperwork the notes do not mention/u);
  assert.match(prompt, /the firm's own policies and ways of working/u);
  assert.match(
    prompt,
    /Never state the status of anything the email or the firm's notes do not tell you, in either direction/u,
  );
  assert.match(
    prompt,
    /Name no team, department, person, role, system, portal or process that the firm's notes or the email do not name/u,
  );
  assert.match(
    prompt,
    /not on our list or that the office will confirm whether we manage it \(never that the firm does not manage it/u,
  );
  assert.doesNotMatch(prompt, /Nothing has been done yet when you write/u);
  assert.match(prompt, /Never comment on the sender's name or email address/u);
});

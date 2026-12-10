import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BadAnswer,
  decide,
  parseDecision,
  requestExtra,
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
    "",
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
import type { InboxEmail } from "../src/mailbox.ts";

test("parseDecision reads a draft, cleaned, even inside a code fence", () => {
  const decision = parseDecision(
    '```json\n{"decision":"draft","category":"repair","reason":"leak","reply":"Hi Sam \u2014 we are on it."}\n```',
  );
  assert.deepEqual(decision, {
    kind: "draft",
    category: "repair",
    reason: "leak",
    reply: "Hi Sam, we are on it.",
  });
});

test("parseDecision reads a skip and maps unknown categories to other", () => {
  assert.deepEqual(
    parseDecision(
      '{"decision":"skip","category":"newsletter","reason":"ad","reply":""}',
    ),
    {
      kind: "skip",
      category: "other",
      reason: "ad",
    },
  );
});

test("parseDecision accepts real line breaks inside the reply string", () => {
  const answer =
    '{"decision": "draft", "category": "repair", "reason": "leak", "reply": "Hi Priya,\n\nPlease call.\tNow \\"please\\"."}';
  assert.deepEqual(parseDecision(answer), {
    kind: "draft",
    category: "repair",
    reason: "leak",
    reply: 'Hi Priya,\n\nPlease call.\tNow "please".',
  });
});

test("parseDecision refuses answers it cannot use", () => {
  assert.throws(() => parseDecision("Sure! Here is the reply."), BadAnswer);
  assert.throws(
    () => parseDecision('{"decision":"draft","category":"repair","reply":""}'),
    BadAnswer,
  );
  assert.throws(() => parseDecision('{"decision":"maybe"}'), BadAnswer);
  assert.throws(() => parseDecision("{not json}"), BadAnswer);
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
    "VOICE NOTES",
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
    "",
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
    "",
    email,
  );
  await assert.rejects(refused, BadAnswer);
});

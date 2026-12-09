import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent, type Decide } from "../src/agent.ts";
import { checkCall, type Graph, type GraphCall } from "../src/graph.ts";
import { MARKER } from "../src/mailbox.ts";
import { BadAnswer } from "../src/model.ts";

const box = "office@firm.example";
const now = new Date("2026-12-09T22:00:00Z");

type FakeMessage = {
  id: string;
  conversationId: string;
  receivedDateTime: string;
  sentDateTime?: string;
  subject: string;
  from: { emailAddress: { name: string; address: string } };
  toRecipients: unknown[];
  isDraft: boolean;
  categories: string[];
  body: { contentType: string; content: string };
  marker?: string;
};

/** A mailbox in memory that answers the agent's Graph calls and checks each against the guard. */
function fakeMailbox(inbox: FakeMessage[]) {
  const messages = [...inbox];
  const calls: string[] = [];
  const graph: Graph = {
    mailbox: box,
    async call(request: GraphCall) {
      checkCall(request.method, request.path, request.body, box);
      calls.push(
        `${request.method} ${request.path.split("/").slice(3).join("/")}`,
      );
      const id = request.path.split("/")[4] ?? "";
      if (
        request.method === "GET" &&
        request.path.endsWith("/inbox/messages")
      ) {
        return {
          value: messages
            .filter((m) => !m.isDraft)
            .map((m) => ({
              ...m,
              singleValueExtendedProperties:
                m.marker === undefined ? [] : [{ id: MARKER, value: m.marker }],
            })),
        };
      }
      if (request.method === "GET") {
        const conversation = /conversationId eq '(.+)'/u.exec(
          request.query?.$filter ?? "",
        )?.[1];
        return {
          value: messages.filter((m) => m.conversationId === conversation),
        };
      }
      if (request.method === "POST") {
        const original = messages.find((m) => m.id === id);
        assert.ok(original);
        const draft: FakeMessage = {
          ...original,
          id: `draft-${id}`,
          isDraft: true,
          categories: [],
          from: { emailAddress: { name: "Office", address: box } },
          toRecipients: [original.from],
          body: {
            contentType: "html",
            content: "<html><body><div>quoted</div></body></html>",
          },
        };
        messages.push(draft);
        return draft;
      }
      const target = messages.find((m) => m.id === id);
      assert.ok(target);
      const patch = request.body as {
        body?: FakeMessage["body"];
        categories?: string[];
        singleValueExtendedProperties?: Array<{ value: string }>;
      };
      if (patch.body !== undefined) target.body = patch.body;
      if (patch.categories !== undefined) target.categories = patch.categories;
      if (patch.singleValueExtendedProperties !== undefined)
        target.marker = patch.singleValueExtendedProperties[0]?.value;
      return target;
    },
  };
  return { graph, messages, calls };
}

function message(
  id: string,
  from: string,
  subject: string,
  receivedDateTime = "2026-12-09T21:50:00Z",
): FakeMessage {
  return {
    id,
    conversationId: `conv-${id}`,
    receivedDateTime,
    subject,
    from: { emailAddress: { name: "Sam Lee", address: from } },
    toRecipients: [{ emailAddress: { name: "", address: box } }],
    isDraft: false,
    categories: [],
    body: {
      contentType: "text",
      content: "Water is coming through my ceiling in unit 204.",
    },
  };
}

const settings = {
  lookbackHours: 24,
  category: "AI draft",
  voice: "Kind regards, Example Strata",
  dryRun: false,
};
const silent = () => undefined;

const drafts: Decide = async () => ({
  decision: {
    kind: "draft",
    category: "repair",
    reason: "leak",
    reply: "Hi Sam,\n\nWe are sending someone.\n\nKind regards",
  },
  usage: { inputTokens: 1, outputTokens: 1 },
});

test("an email that needs a reply becomes one threaded draft with the category, and the email is marked", async () => {
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Leak")]);
  const agent = createAgent(mail.graph, drafts, settings, silent);
  assert.deepEqual(await agent.runOnce(now), {
    drafted: 1,
    skipped: 0,
    failed: 0,
  });
  const draft = mail.messages.find((m) => m.id === "draft-m1");
  assert.ok(draft);
  assert.deepEqual(draft.categories, ["AI draft"]);
  assert.match(
    draft.body.content,
    /<body><div>Hi Sam,<\/div><div><br><\/div><div>We are sending someone\.<\/div>.*<div>quoted<\/div>/u,
  );
  assert.equal(
    mail.messages.find((m) => m.id === "m1")?.marker,
    "drafted:repair",
  );
  // A second poll finds nothing new and writes nothing.
  assert.deepEqual(await agent.runOnce(now), {
    drafted: 0,
    skipped: 0,
    failed: 0,
  });
  assert.equal(mail.messages.filter((m) => m.isDraft).length, 1);
});

test("a deleted draft is not written again", async () => {
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Leak")]);
  const agent = createAgent(mail.graph, drafts, settings, silent);
  await agent.runOnce(now);
  mail.messages.splice(
    mail.messages.findIndex((m) => m.id === "draft-m1"),
    1,
  );
  await agent.runOnce(now);
  assert.equal(mail.messages.filter((m) => m.isDraft).length, 0);
});

test("a crash between drafting and marking does not double the draft", async () => {
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Leak")]);
  const original = mail.graph.call;
  let failMarkerOnce = true;
  mail.graph.call = async (request) => {
    if (
      failMarkerOnce &&
      request.method === "PATCH" &&
      (request.body as object) &&
      "singleValueExtendedProperties" in (request.body as object)
    ) {
      failMarkerOnce = false;
      throw new Error("network dropped");
    }
    return original(request);
  };
  const agent = createAgent(mail.graph, drafts, settings, silent);
  assert.equal((await agent.runOnce(now)).failed, 1);
  assert.equal((await agent.runOnce(now)).skipped, 1);
  assert.equal(mail.messages.filter((m) => m.isDraft).length, 1);
  assert.equal(
    mail.messages.find((m) => m.id === "m1")?.marker,
    "skipped:drafted",
  );
});

test("machine mail and answered conversations are skipped without asking the model", async () => {
  const answered = message(
    "m2",
    "pat@gmail.com",
    "Fees",
    "2026-12-09T21:00:00Z",
  );
  const reply = {
    ...message("s1", box, "RE: Fees", "2026-12-09T21:30:00Z"),
    conversationId: "conv-m2",
    sentDateTime: "2026-12-09T21:30:00Z",
    isDraft: false,
  };
  const mail = fakeMailbox([
    message("m1", "no-reply@bank.example", "Statement"),
    answered,
    reply,
  ]);
  let asked = 0;
  const agent = createAgent(
    mail.graph,
    async (e) => {
      asked += 1;
      return drafts(e);
    },
    settings,
    silent,
  );
  const result = await agent.runOnce(now);
  assert.equal(asked, 0);
  assert.equal(result.drafted, 0);
  assert.equal(
    mail.messages.find((m) => m.id === "m1")?.marker,
    "skipped:no_reply_sender",
  );
  assert.equal(
    mail.messages.find((m) => m.id === "m2")?.marker,
    "skipped:answered",
  );
});

test("a reply naming a stranger's link is not drafted", async () => {
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Leak")]);
  const phishy: Decide = async () => ({
    decision: {
      kind: "draft",
      category: "other",
      reason: "x",
      reply: "Pay at https://evil.example/pay",
    },
    usage: { inputTokens: 1, outputTokens: 1 },
  });
  await createAgent(mail.graph, phishy, settings, silent).runOnce(now);
  assert.equal(mail.messages.filter((m) => m.isDraft).length, 0);
  assert.equal(
    mail.messages.find((m) => m.id === "m1")?.marker,
    "skipped:unknown_link",
  );
});

test("an outage is retried every poll; three unusable answers give up and mark the email failed", async () => {
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Leak")]);
  const down = createAgent(
    mail.graph,
    async () => {
      throw new Error("503");
    },
    settings,
    silent,
  );
  for (let i = 0; i < 5; i += 1) await down.runOnce(now);
  assert.equal(mail.messages.find((m) => m.id === "m1")?.marker, undefined);
  const bad = createAgent(
    mail.graph,
    async () => {
      throw new BadAnswer("not json");
    },
    settings,
    silent,
  );
  await bad.runOnce(now);
  await bad.runOnce(now);
  assert.equal(mail.messages.find((m) => m.id === "m1")?.marker, undefined);
  await bad.runOnce(now);
  assert.equal(mail.messages.find((m) => m.id === "m1")?.marker, "failed");
});

test("dry run writes nothing", async () => {
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Leak")]);
  await createAgent(
    mail.graph,
    drafts,
    { ...settings, dryRun: true },
    silent,
  ).runOnce(now);
  assert.equal(
    mail.calls.some((c) => c.startsWith("POST") || c.startsWith("PATCH")),
    false,
  );
});

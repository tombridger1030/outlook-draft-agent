import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgent, type Decide } from "../src/agent.ts";
import { checkCall, type Graph, type GraphCall } from "../src/graph.ts";
import type { LibraryEntry } from "../src/library.ts";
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
  attachments?: Array<{ name: string; contentBytes: string }>;
};

/** A mailbox in memory that answers the agent's Graph calls and checks each against the guard. */
function fakeMailbox(inbox: FakeMessage[]) {
  const messages = [...inbox];
  const calls: string[] = [];
  const headers: Array<Record<string, string> | undefined> = [];
  const graph: Graph = {
    mailbox: box,
    async call(request: GraphCall) {
      checkCall(request.method, request.path, request.body, box);
      calls.push(
        `${request.method} ${request.path.split("/").slice(3).join("/")}`,
      );
      headers.push(request.headers);
      const id = request.path.split("/")[4] ?? "";
      const withMarker = (m: FakeMessage) => ({
        ...m,
        singleValueExtendedProperties:
          m.marker === undefined ? [] : [{ id: MARKER, value: m.marker }],
      });
      if (
        request.method === "GET" &&
        request.path.endsWith("/inbox/messages")
      ) {
        const since = /receivedDateTime ge (\S+)/u.exec(
          request.query?.$filter ?? "",
        )?.[1];
        const inbox = messages
          .filter((m) => !m.isDraft && m.receivedDateTime >= (since ?? ""))
          .sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime));
        if (request.query?.$orderby === "receivedDateTime desc")
          inbox.reverse();
        return page(
          inbox.map(withMarker),
          request,
          "mailFolders('inbox')/messages",
        );
      }
      if (request.method === "GET" && id !== "") {
        const found = messages.find((m) => m.id === id);
        assert.ok(found);
        return withMarker(found);
      }
      if (request.method === "GET") {
        const conversation = /conversationId eq '(.+)'/u.exec(
          request.query?.$filter ?? "",
        )?.[1];
        return page(
          messages.filter((m) => m.conversationId === conversation),
          request,
          "messages",
        );
      }
      if (request.method === "POST" && request.path.endsWith("/attachments")) {
        const draft = messages.find((m) => m.id === id);
        assert.ok(draft?.isDraft);
        const file = request.body as { name: string; contentBytes: string };
        draft.attachments = [...(draft.attachments ?? []), file];
        return { id: `att-${draft.attachments.length}` };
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
  return { graph, messages, calls, headers };
}

/**
 * One page of a list, as Graph pages it: at most $top items from $skip, and a next-page link
 * while more remain. Like Graph, the link writes the path its own way.
 */
function page(items: unknown[], request: GraphCall, linkPath: string) {
  const top = Number(request.query?.$top ?? 10);
  const skip = Number(request.query?.$skip ?? 0);
  const next = new URLSearchParams({
    ...request.query,
    $skip: String(skip + top),
  });
  return {
    value: items.slice(skip, skip + top),
    ...(skip + top < items.length
      ? {
          "@odata.nextLink": `https://graph.microsoft.com/v1.0/users/${box}/${linkPath}?${next}`,
        }
      : {}),
  };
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
  ownerCheckCategory: "AI draft: check owner",
  voice: "Kind regards, Example Strata",
  library: [] as LibraryEntry[],
  timeZone: null as string | null,
  dryRun: false,
};
const silent = () => undefined;

const drafts: Decide = async () => ({
  decision: {
    kind: "draft",
    category: "repair",
    reason: "leak",
    reply: "Hi Sam,\n\nWe are sending someone.\n\nKind regards",
    attachments: [],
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

test("30 new emails behind 120 handled ones are all drafted, oldest first", async () => {
  const at = (minute: number) =>
    new Date(Date.UTC(2026, 11, 9, 19, minute)).toISOString();
  const fresh = Array.from({ length: 30 }, (_, i) =>
    message(`new${i}`, `sender${i}@example.com`, `Question ${i}`, at(i)),
  );
  const handled = Array.from({ length: 120 }, (_, i) => ({
    ...message(`old${i}`, `owner${i}@example.com`, `Done ${i}`, at(30 + i)),
    marker: "drafted:repair",
  }));
  const mail = fakeMailbox([...handled, ...fresh]);
  const order: string[] = [];
  const agent = createAgent(
    mail.graph,
    async (email) => {
      order.push(email.id);
      return drafts(email);
    },
    settings,
    silent,
  );
  assert.deepEqual(await agent.runOnce(now), {
    drafted: 30,
    skipped: 0,
    failed: 0,
  });
  assert.deepEqual(
    order,
    fresh.map((m) => m.id),
  );
  for (const m of fresh)
    assert.equal(
      mail.messages.find((x) => x.id === m.id)?.marker,
      "drafted:repair",
    );
  // The handled ones were neither read in full nor drafted again.
  assert.equal(
    mail.calls.some((c) => /^GET messages\/old/u.test(c)),
    false,
  );
  assert.equal(mail.messages.filter((m) => m.isDraft).length, 30);
  // The listing took two pages of 100 and asked for the second on its own path.
  assert.equal(
    mail.calls.filter((c) => c === "GET mailFolders/inbox/messages").length,
    2,
  );
});

test("a draft on a later page of a long conversation still counts as drafted", async () => {
  const first = message("m1", "sam@gmail.com", "Leak", "2026-12-09T20:00:00Z");
  const chatter = Array.from({ length: 60 }, (_, i) => ({
    ...message(`c${i}`, "sam@gmail.com", "RE: Leak", "2026-12-08T10:00:00Z"),
    conversationId: "conv-m1",
  }));
  const oldDraft = {
    ...message("d1", box, "RE: Leak", "2026-12-08T11:00:00Z"),
    conversationId: "conv-m1",
    isDraft: true,
    categories: ["AI draft"],
  };
  const mail = fakeMailbox([...chatter, oldDraft, first]);
  const result = await createAgent(
    mail.graph,
    drafts,
    settings,
    silent,
  ).runOnce(now);
  assert.deepEqual(result, { drafted: 0, skipped: 1, failed: 0 });
  assert.equal(
    mail.messages.find((m) => m.id === "m1")?.marker,
    "skipped:drafted",
  );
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
      attachments: [],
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

test("chosen library documents are attached to the draft, and the time zone goes with createReply", async () => {
  const dir = mkdtempSync(join(tmpdir(), "oda-library-"));
  writeFileSync(join(dir, "bylaws.pdf"), "%PDF-1.4 bylaws");
  writeFileSync(join(dir, "form-k.pdf"), "%PDF-1.4 form k");
  const library: LibraryEntry[] = ["bylaws", "form-k"].map((id) => ({
    id,
    title: id,
    about: "",
    path: join(dir, `${id}.pdf`),
    name: `${id}.pdf`,
    contentType: "application/pdf",
    checkOwner: false,
  }));
  const mail = fakeMailbox([message("m1", "sam@gmail.com", "Bylaws please")]);
  const withBylaws: Decide = async () => ({
    decision: {
      kind: "draft",
      category: "owner_question",
      reason: "bylaws",
      reply: "Hi Sam,\n\nThe bylaws are attached.",
      attachments: ["bylaws"],
    },
    usage: { inputTokens: 1, outputTokens: 1 },
  });
  await createAgent(
    mail.graph,
    withBylaws,
    { ...settings, library, timeZone: "Pacific Standard Time" },
    silent,
  ).runOnce(now);
  const draft = mail.messages.find((m) => m.id === "draft-m1");
  assert.deepEqual(
    draft?.attachments?.map((a) => [
      a.name,
      Buffer.from(a.contentBytes, "base64").toString(),
    ]),
    [["bylaws.pdf", "%PDF-1.4 bylaws"]],
  );
  const createReply = mail.calls.findIndex((c) => c.endsWith("/createReply"));
  assert.deepEqual(mail.headers[createReply], {
    Prefer: 'outlook.timezone="Pacific Standard Time"',
  });
  // The category, which marks a draft as finished, is set after the files are added.
  const attached = mail.calls.findIndex((c) => c.endsWith("/attachments"));
  const categorised = mail.calls.findIndex(
    (c, i) => i > createReply && c.startsWith("PATCH messages/draft-m1"),
  );
  assert.ok(attached > createReply && categorised > attached);
  assert.deepEqual(draft?.categories, ["AI draft"]);
});

test("a draft that attaches an owner-only document also gets the check-owner category", async () => {
  const dir = mkdtempSync(join(tmpdir(), "oda-library-"));
  writeFileSync(join(dir, "statement-305.pdf"), "%PDF-1.4 statement");
  const library: LibraryEntry[] = [
    {
      id: "statement-305",
      title: "Statement, unit 305",
      about: "Only for the owner of unit 305.",
      path: join(dir, "statement-305.pdf"),
      name: "statement-305.pdf",
      contentType: "application/pdf",
      checkOwner: true,
    },
  ];
  const mail = fakeMailbox([
    message("m1", "mei@example.com", "My statement"),
    message("m2", "sam@example.com", "Leak"),
  ]);
  const replies: Decide = async (email) => ({
    decision: {
      kind: "draft",
      category: "levy_month_end",
      reason: "statement",
      reply: "Hi,\n\nYour statement is attached.",
      attachments: email.id === "m1" ? ["statement-305"] : [],
    },
    usage: { inputTokens: 1, outputTokens: 1 },
  });
  await createAgent(
    mail.graph,
    replies,
    { ...settings, library },
    silent,
  ).runOnce(now);
  assert.deepEqual(mail.messages.find((m) => m.id === "draft-m1")?.categories, [
    "AI draft",
    "AI draft: check owner",
  ]);
  assert.deepEqual(mail.messages.find((m) => m.id === "draft-m2")?.categories, [
    "AI draft",
  ]);
});

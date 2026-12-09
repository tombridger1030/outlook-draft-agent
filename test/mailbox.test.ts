import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCall, type Graph, type GraphCall } from "../src/graph.ts";
import { conversationState, listInbox, MARKER } from "../src/mailbox.ts";

const box = "office@firm.example";

function graphAnswering(answer: (request: GraphCall) => unknown): {
  graph: Graph;
  seen: GraphCall[];
} {
  const seen: GraphCall[] = [];
  return {
    seen,
    graph: {
      mailbox: box,
      async call(request) {
        checkCall(request.method, request.path, request.body, box);
        seen.push(request);
        return answer(request);
      },
    },
  };
}

test("listInbox asks for plain text, the headers and the marker, and reads Graph's shape", async () => {
  const { graph, seen } = graphAnswering(() => ({
    value: [
      {
        "@odata.type": "#microsoft.graph.message",
        id: "AAMkAD1=",
        conversationId: "AAQkAD1=",
        receivedDateTime: "2026-12-09T21:50:00Z",
        subject: "Leak",
        from: { emailAddress: { name: "Sam Lee", address: "sam@example.com" } },
        toRecipients: [{ emailAddress: { name: "Office", address: box } }],
        ccRecipients: [],
        body: { contentType: "text", content: "Water everywhere" },
        internetMessageHeaders: [
          { name: "Auto-Submitted", value: "no" },
          { name: "List-Id", value: "<x.example>" },
        ],
        isDraft: false,
        singleValueExtendedProperties: [
          { id: MARKER, value: "drafted:repair" },
        ],
      },
      {
        "@odata.type": "#microsoft.graph.eventMessageRequest",
        id: "AAMkAD2=",
        conversationId: "AAQkAD2=",
        receivedDateTime: "2026-12-09T21:40:00Z",
        subject: "Council meeting",
        from: { emailAddress: { name: "Frank", address: "frank@example.com" } },
        toRecipients: [],
        ccRecipients: [],
        body: { contentType: "text", content: "" },
        isDraft: false,
      },
      { id: "broken" },
    ],
  }));
  const emails = await listInbox(graph, new Date("2026-12-08T22:00:00Z"));
  const request = seen[0];
  assert.ok(request);
  assert.equal(
    request.query?.$filter,
    "receivedDateTime ge 2026-12-08T22:00:00.000Z",
  );
  assert.equal(
    request.query?.$expand,
    `singleValueExtendedProperties($filter=id eq '${MARKER}')`,
  );
  assert.match(request.query?.$select ?? "", /internetMessageHeaders/u);
  assert.equal(request.headers?.Prefer, 'outlook.body-content-type="text"');
  assert.equal(emails.length, 2);
  assert.deepEqual(emails[0]?.headers, {
    "auto-submitted": "no",
    "list-id": "<x.example>",
  });
  assert.equal(emails[0]?.handled, "drafted:repair");
  assert.equal(emails[0]?.text, "Water everywhere");
  assert.equal(emails[1]?.kind, "meeting");
  assert.equal(emails[1]?.handled, null);
});

test("conversationState escapes the id, finds our draft, and only counts our own later replies", async () => {
  const email = {
    id: "AAMkAD1=",
    conversationId: "it's",
    receivedAt: "2026-12-09T21:00:00Z",
    subject: "",
    from: null,
    to: [],
    cc: [],
    text: "",
    headers: {},
    isDraft: false,
    kind: "message" as const,
    handled: null,
  };
  const sentByUs = (at: string) => ({
    isDraft: false,
    categories: [],
    from: { emailAddress: { name: "", address: box } },
    sentDateTime: at,
  });

  const earlier = graphAnswering(() => ({
    value: [sentByUs("2026-12-09T20:00:00Z")],
  }));
  assert.equal(
    await conversationState(earlier.graph, email, "AI draft"),
    "open",
  );
  assert.equal(earlier.seen[0]?.query?.$filter, "conversationId eq 'it''s'");

  const later = graphAnswering(() => ({
    value: [sentByUs("2026-12-09T21:30:00Z")],
  }));
  assert.equal(
    await conversationState(later.graph, email, "AI draft"),
    "answered",
  );

  const otherDraft = graphAnswering(() => ({
    value: [{ isDraft: true, categories: ["Other"], from: null }],
  }));
  assert.equal(
    await conversationState(otherDraft.graph, email, "AI draft"),
    "open",
  );

  const ours = graphAnswering(() => ({
    value: [{ isDraft: true, categories: ["AI draft"], from: null }],
  }));
  assert.equal(
    await conversationState(ours.graph, email, "AI draft"),
    "drafted",
  );
});

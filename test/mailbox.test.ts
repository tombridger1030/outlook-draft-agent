import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCall, type Graph, type GraphCall } from "../src/graph.ts";
import {
  conversationState,
  listInbox,
  MARKER,
  readEmail,
} from "../src/mailbox.ts";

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

test("listInbox lists only ids, times and the marker, oldest first, through every page", async () => {
  const pageTwo = new URLSearchParams({ $top: "2", $skip: "2" });
  const { graph, seen } = graphAnswering((request) =>
    request.query?.$skip === undefined
      ? {
          value: [
            { id: "A1=", receivedDateTime: "2026-12-09T20:00:00Z" },
            {
              id: "A2=",
              receivedDateTime: "2026-12-09T20:01:00Z",
              singleValueExtendedProperties: [
                { id: MARKER, value: "drafted:repair" },
              ],
            },
          ],
          // Graph writes the Inbox as mailFolders('inbox') in its links.
          "@odata.nextLink": `https://graph.microsoft.com/v1.0/users/${box}/mailFolders('inbox')/messages?${pageTwo}`,
        }
      : {
          value: [
            { id: "A2=", receivedDateTime: "2026-12-09T20:01:00Z" },
            { id: "A3=", receivedDateTime: "2026-12-09T20:02:00Z" },
            { id: "broken" },
          ],
        },
  );
  const entries = await listInbox(graph, new Date("2026-12-08T22:00:00Z"), 2);
  assert.deepEqual(entries, [
    { id: "A1=", receivedAt: "2026-12-09T20:00:00Z", handled: null },
    {
      id: "A2=",
      receivedAt: "2026-12-09T20:01:00Z",
      handled: "drafted:repair",
    },
    { id: "A3=", receivedAt: "2026-12-09T20:02:00Z", handled: null },
  ]);
  const [first, second] = seen;
  assert.equal(
    first?.query?.$filter,
    "receivedDateTime ge 2026-12-08T22:00:00.000Z",
  );
  assert.equal(first?.query?.$orderby, "receivedDateTime asc");
  assert.equal(first?.query?.$select, "id,receivedDateTime");
  assert.equal(
    first?.query?.$expand,
    `singleValueExtendedProperties($filter=id eq '${MARKER}')`,
  );
  // The next page is asked for on the agent's own path, with the link's paging.
  assert.equal(second?.path, `/users/${box}/mailFolders/inbox/messages`);
  assert.deepEqual(second?.query, { $top: "2", $skip: "2" });
  assert.equal(seen.length, 2);
});

test("a next-page link to another host, or one that repeats its page, is refused", async () => {
  const elsewhere = graphAnswering(() => ({
    value: [],
    "@odata.nextLink": "https://evil.example/v1.0/users/x/messages?$skip=2",
  }));
  await assert.rejects(
    listInbox(elsewhere.graph, new Date("2026-12-08T22:00:00Z")),
    /evil\.example/u,
  );
  const same = graphAnswering((request) => ({
    value: [],
    "@odata.nextLink": `https://graph.microsoft.com/v1.0/users/${box}/messages?${new URLSearchParams(request.query)}`,
  }));
  await assert.rejects(
    listInbox(same.graph, new Date("2026-12-08T22:00:00Z")),
    /repeats/u,
  );
});

test("readEmail asks for plain text, the headers and the marker, and reads Graph's shape", async () => {
  const { graph, seen } = graphAnswering((request) =>
    request.path.endsWith("/AAMkAD1=")
      ? {
          "@odata.type": "#microsoft.graph.message",
          id: "AAMkAD1=",
          conversationId: "AAQkAD1=",
          receivedDateTime: "2026-12-09T21:50:00Z",
          subject: "Leak",
          from: {
            emailAddress: { name: "Sam Lee", address: "sam@example.com" },
          },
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
        }
      : request.path.endsWith("/AAMkAD2=")
        ? {
            "@odata.type": "#microsoft.graph.eventMessageRequest",
            id: "AAMkAD2=",
            conversationId: "AAQkAD2=",
            receivedDateTime: "2026-12-09T21:40:00Z",
            subject: "Council meeting",
            from: {
              emailAddress: { name: "Frank", address: "frank@example.com" },
            },
            body: { contentType: "text", content: "" },
            isDraft: false,
          }
        : { id: "broken" },
  );
  const email = await readEmail(graph, "AAMkAD1=");
  const request = seen[0];
  assert.equal(request?.path, `/users/${box}/messages/AAMkAD1=`);
  assert.equal(
    request?.query?.$expand,
    `singleValueExtendedProperties($filter=id eq '${MARKER}')`,
  );
  assert.match(request?.query?.$select ?? "", /internetMessageHeaders/u);
  assert.equal(request?.headers?.Prefer, 'outlook.body-content-type="text"');
  assert.deepEqual(email?.headers, {
    "auto-submitted": "no",
    "list-id": "<x.example>",
  });
  assert.equal(email?.handled, "drafted:repair");
  assert.equal(email?.text, "Water everywhere");
  const meeting = await readEmail(graph, "AAMkAD2=");
  assert.equal(meeting?.kind, "meeting");
  assert.equal(meeting?.handled, null);
  assert.equal(await readEmail(graph, "AAMkAD3="), null);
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

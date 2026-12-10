import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxEmail } from "../src/mailbox.ts";
import { ruleSkip } from "../src/triage.ts";

const box = "office@firm.example";

function email(change: Partial<InboxEmail> = {}): InboxEmail {
  return {
    id: "AAk=",
    conversationId: "C1",
    receivedAt: "2026-12-09T20:00:00Z",
    subject: "Leak in unit 204",
    from: { name: "Sam Lee", address: "sam@gmail.com" },
    to: [{ name: "", address: box }],
    cc: [],
    text: "Water is coming through my ceiling.",
    headers: {},
    isDraft: false,
    kind: "message",
    handled: null,
    ...change,
  };
}

test("a person's email goes to the model", () => {
  assert.equal(ruleSkip(email(), box), null);
  assert.equal(
    ruleSkip(email({ headers: { "auto-submitted": "no" } }), box),
    null,
  );
  assert.equal(
    ruleSkip(email({ subject: "Accepting the quote for the roof" }), box),
    null,
  );
});

test("machine mail is skipped by rules", () => {
  const cases: Array<[Partial<InboxEmail>, string]> = [
    [
      { from: { name: "Bank", address: "no-reply@bank.example" } },
      "no_reply_sender",
    ],
    [
      { from: { name: "", address: "noreply.billing@utility.example" } },
      "no_reply_sender",
    ],
    [
      { from: { name: "", address: "MAILER-DAEMON@mx.example" } },
      "no_reply_sender",
    ],
    [{ from: { name: "Me", address: "Office@firm.example" } }, "from_self"],
    [{ from: null }, "no_sender"],
    [{ headers: { "auto-submitted": "auto-replied" } }, "auto_submitted"],
    [{ headers: { precedence: "bulk" } }, "bulk"],
    [
      { headers: { "list-unsubscribe": "<https://x.example/u>" } },
      "mailing_list",
    ],
    [{ subject: "Automatic reply: Leak in unit 204" }, "auto_reply"],
    [{ subject: "Undeliverable: Notice" }, "auto_reply"],
    [{ subject: "Accepted: Council meeting" }, "auto_reply"],
    [{ kind: "meeting" }, "meeting"],
    [{ isDraft: true }, "draft"],
  ];
  for (const [change, why] of cases)
    assert.equal(ruleSkip(email(change), box), why, JSON.stringify(change));
});

test("a sender in the mailbox's own domain is treated like anyone else", () => {
  // Live test emails come from shared mailboxes in the same tenant; only the mailbox itself is skipped.
  assert.equal(
    ruleSkip(
      email({
        from: { name: "Daniela Ruiz", address: "daniela.ruiz@firm.example" },
      }),
      box,
    ),
    null,
  );
  assert.equal(
    ruleSkip(email({ from: { name: "Office", address: box } }), box),
    "from_self",
  );
});

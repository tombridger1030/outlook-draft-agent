import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanReply,
  hasEmDash,
  insertReply,
  replyToHtml,
  unknownHosts,
} from "../src/text.ts";

test("cleanReply removes em dashes and markdown", () => {
  const cleaned = cleanReply(
    "Hi Sam \u2014 thanks for **this**.\n\n\n## Next\nWe will call.  ",
  );
  assert.equal(cleaned, "Hi Sam, thanks for this.\n\nNext\nWe will call.");
  assert.equal(hasEmDash(cleaned), false);
});

test("replyToHtml escapes and keeps paragraphs and line breaks", () => {
  assert.equal(
    replyToHtml("Hi <Sam> & co,\n\nSee you.\nAlex"),
    "<div>Hi &lt;Sam&gt; &amp; co,</div><div><br></div><div>See you.<br>Alex</div>",
  );
});

test("insertReply puts the reply right after <body>, above the quote", () => {
  const draft =
    '<html><head></head><body dir="ltr"><div id="divRplyFwdMsg">quoted</div></body></html>';
  assert.equal(
    insertReply(draft, "<div>Hi</div>"),
    '<html><head></head><body dir="ltr"><div>Hi</div><div><br></div><div id="divRplyFwdMsg">quoted</div></body></html>',
  );
  assert.equal(
    insertReply("plain", "<div>Hi</div>"),
    "<div>Hi</div><div><br></div>plain",
  );
});

test("unknownHosts flags links and addresses that are not in the known text", () => {
  const known =
    "Our site is www.example-strata.ca and office@example-strata.ca\nowner@gmail.com";
  assert.deepEqual(
    unknownHosts(
      "See https://example-strata.ca/forms or email office@example-strata.ca.",
      known,
    ),
    [],
  );
  assert.deepEqual(unknownHosts("Reply to owner@gmail.com", known), []);
  assert.deepEqual(
    unknownHosts("Pay at https://evil.example/pay?x=1 now", known),
    ["evil.example"],
  );
  assert.deepEqual(unknownHosts("Write to billing@pay-here.example", known), [
    "pay-here.example",
  ]);
  assert.deepEqual(unknownHosts("Unit 204 at 9 am, $1,200.50 due.", known), []);
});

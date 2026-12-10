import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanReply,
  composeReply,
  notesSection,
  signOffFrom,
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

test("signOffFrom reads the text under the Sign-off heading, up to the next heading", () => {
  assert.equal(
    signOffFrom(
      "# Notes\n\nHi.\n\n## Sign-off\n\nKind regards,\n\nThe Team\n\n## Other\n\nx",
    ),
    "Kind regards,\n\nThe Team",
  );
  assert.equal(signOffFrom("### Sign off\nBest,\nAlex"), "Best,\nAlex");
  assert.equal(signOffFrom("# Notes\nno sign-off section"), null);
});

test("composeReply lays out any model's reply the same way", () => {
  const signOff = "Kind regards,\n\nThe Team";
  // Sign-off written as its own paragraphs by the model is replaced, not doubled.
  assert.equal(
    composeReply(
      {
        greeting: "Hi Ana",
        paragraphs: [
          "Thanks for the photos.",
          "Kind regards,",
          "The Team\nFirm",
        ],
      },
      signOff,
    ),
    "Hi Ana,\n\nThanks for the photos.\n\nKind regards,\n\nThe Team",
  );
  // "With regards to" is a sentence, not a sign-off.
  assert.equal(
    composeReply(
      {
        greeting: "",
        paragraphs: ["With regards to the gate, council meets Monday."],
      },
      signOff,
    ),
    "With regards to the gate, council meets Monday.\n\nKind regards,\n\nThe Team",
  );
  // A list inside a paragraph keeps its line breaks.
  assert.equal(
    composeReply(
      {
        greeting: "Hello Sam,",
        paragraphs: ["Please send:\n- a photo\n- a time"],
      },
      null,
    ),
    "Hello Sam,\n\nPlease send:\n- a photo\n- a time",
  );
});

test("notesSection reads the section whose heading matches, up to the next heading", () => {
  const notes =
    "# Notes\n\n## Buildings we manage\n\n- Maple Court\n- Willow Court\n\n## Sign-off\n\nThanks";
  assert.equal(
    notesSection(notes, /buildings we manage/iu),
    "- Maple Court\n- Willow Court",
  );
  assert.equal(notesSection(notes, /contacts/iu), null);
  // The whole heading must match, so "Sign" alone finds nothing.
  assert.equal(notesSection(notes, /sign/iu), null);
});

test("composeReply drops lines that only list attachments", () => {
  assert.equal(
    composeReply(
      {
        greeting: "Hello Martin,",
        paragraphs: [
          "The noise rules are in the attached bylaws.",
          "Attached: hg-bylaws.",
          "Attached is the certificate.\nAttachments: hg-insurance-certificate, hg-bylaws",
        ],
      },
      "Kind regards,\nThe Team",
    ),
    "Hello Martin,\n\nThe noise rules are in the attached bylaws.\n\nAttached is the certificate.\n\nKind regards,\nThe Team",
  );
});

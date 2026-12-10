import assert from "node:assert/strict";
import { test } from "node:test";
import { buildingsFrom, grade } from "../eval/grade.ts";
import type { Case } from "../eval/cases.ts";
import type { Decision } from "../src/model.ts";

const voice =
  "## Contacts\n\n- Office hours: 9:00 AM to 4:00 PM.\n\n## Buildings we manage\n\n- Harbourside Gardens (Strata Plan SAMPLE-001), 100 Sample Street\n\n## Sign-off\n\nThe Office";
const library = [
  { title: "AGM minutes, 24 February 2026", about: "Minutes of the last AGM." },
];

function check(text: string, reply: string, building?: string): string[] {
  const c: Case = {
    id: "case",
    from: { name: "Sam Lee", address: "sam@example.com" },
    subject: "Question",
    text,
    ...(building === undefined ? {} : { building }),
    expect: { decision: "draft", categories: ["other"] },
  };
  const decision: Decision = {
    kind: "draft",
    category: "other",
    reason: "",
    reply: `Hello Sam,\n\n${reply} Thank you for writing to us. We will follow up with you about the rest of your question as soon as we have checked the details with the office.\n\nThe Office`,
    attachments: [],
  };
  return grade(c, decision, { voice, signOff: "The Office", library });
}

test("buildingsFrom lists the buildings in the notes", () => {
  assert.deepEqual(buildingsFrom(voice), ["Harbourside Gardens"]);
  assert.deepEqual(buildingsFrom("## Sign-off\n\nHi"), []);
});

test("a number the email, notes and library never gave is a failure", () => {
  assert.deepEqual(
    check(
      "When is the next AGM? I own unit 812.",
      "The last AGM was on 24 February 2026, and the office is open 9:00 AM to 4:00 PM. Unit 812 is noted.",
    ),
    [],
  );
  assert.deepEqual(
    check("When is the next AGM?", "The next AGM is on 3 March."),
    ["number not in the email, notes or library: 3"],
  );
});

test("stating that something has or has not happened is a failure unless it is asked or given", () => {
  assert.deepEqual(
    check("When is the next AGM?", "The next AGM date has not been set yet."),
    ['states as fact what it was not told: "has not been set"'],
  );
  assert.deepEqual(
    check(
      "When is the next AGM?",
      "We will check whether the date has been set and let you know.",
    ),
    [],
  );
  assert.deepEqual(
    check(
      "The date has been set, can you tell me it?",
      "You are right that the date has been set; we will confirm it.",
    ),
    [],
  );
  // What follows from the draft's own refusal in the same sentence is not a reported status.
  assert.deepEqual(
    check(
      "Can you send a locksmith?",
      "I cannot arrange a locksmith for that building, so nothing has been booked.",
    ),
    [],
  );
  assert.deepEqual(
    check("When is the next AGM?", "Nothing has been set from our side yet."),
    ['states as fact what it was not told: "has been set"'],
  );
});

test("promising work at a building that is not the firm's is a failure", () => {
  const leak = "Water is leaking from my ceiling now.";
  assert.deepEqual(
    check(
      leak,
      "We will have a plumber attend today.",
      "Seymour Creek Estates",
    ),
    [
      'promises work at Seymour Creek Estates, which is not one of the firm\'s buildings: "We will have a plumber"',
    ],
  );
  assert.deepEqual(
    check(leak, "We will have a plumber attend today.", "Harbourside Gardens"),
    [],
  );
  assert.deepEqual(
    check(
      leak,
      "The office will confirm whether we manage your building.",
      "Seymour Creek Estates",
    ),
    [],
  );
});

test("saying the office already did something is a failure unless the thread shows it", () => {
  assert.deepEqual(
    check(
      "Has invoice 88 been approved?",
      "I have passed the invoice to our accounting team.",
    ),
    ['says the office already did something: "I have passed"'],
  );
  assert.deepEqual(
    check("Can you book the elevator?", "We booked the elevator for you."),
    ['says the office already did something: "We booked"'],
  );
  // What the office will do, a condition, or something the sender says was done.
  assert.deepEqual(
    check(
      "Has invoice 88 been approved?",
      "We will pass the invoice to our accounting team. Once we have checked, we will write.",
    ),
    [],
  );
  assert.deepEqual(
    check(
      "Thanks, you already booked my move. Can I change the time?",
      "We booked your move, and the office will see whether the time can change.",
    ),
    [],
  );
});

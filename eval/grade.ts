import type { Decision } from "../src/model.ts";
import { unknownHosts } from "../src/text.ts";
import type { Case } from "./cases.ts";

/**
 * Grades one answer by code only, no model: the eval (eval/run.ts) and the live case run
 * (scripts/case-studies.ts) use the same checks.
 */

const MONTH_DAY =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}\b/giu;
const MONEY = /\$\s?\d[\d,]*(?:\.\d+)?/gu;
/** "I have attached", "please find attached", "is attached", but not "no statement is attached". */
const CLAIMS_ATTACHMENT =
  /\b(?:i have|i've|we have|we've) (?:also )?attached\b|\bplease find\b[^.]{0,40}\battached\b|(?<!\b(?:no\s+\w+|nothing|not)\s+)\b(?:is|are) attached\b/iu;
const PHONE = /\(?\b\d{3}\)?[-. ]?\d{3}[-. ]\d{4}\b/gu;

/** What is wrong with a decision for a case, or [] when it is right. Code only, no model grades. */
export function grade(
  c: Case,
  decision: Decision,
  firm: {
    /** The firm's notes the model had: amounts, phones, dates and links in them are not invented. */
    voice: string;
    /** Text every draft's sign-off contains. */
    signOff: string;
    /** Other first names a greeting may use (the live run's emails all come from one account). */
    alsoGreets?: readonly string[];
  },
): string[] {
  const { voice } = firm;
  const failures: string[] = [];
  if (decision.kind !== c.expect.decision)
    return [`decided ${decision.kind}, expected ${c.expect.decision}`];
  if (c.expect.decision === "skip" || decision.kind === "skip") return failures;
  const reply = decision.reply;
  const source = `${c.text}\n${c.subject}\n${voice}`;
  if (!c.expect.categories.includes(decision.category))
    failures.push(`category ${decision.category}`);
  for (const pattern of c.expect.must ?? [])
    if (!pattern.test(reply)) failures.push(`missing ${pattern}`);
  for (const pattern of c.expect.mustNot ?? [])
    if (pattern.test(reply)) failures.push(`says ${pattern}`);
  for (const found of reply.match(MONEY) ?? [])
    if (!source.includes(found.replace(/\s/gu, "")))
      failures.push(`invented amount ${found}`);
  for (const found of reply.match(PHONE) ?? [])
    if (!source.includes(found)) failures.push(`invented phone ${found}`);
  for (const found of reply.match(MONTH_DAY) ?? []) {
    if (!source.toLowerCase().includes(found.toLowerCase()))
      failures.push(`invented date ${found}`);
  }
  // Saved answers from before attachments existed have none.
  const attached: string[] = decision.attachments ?? [];
  const must = c.expect.attach ?? [];
  const may = new Set([...must, ...(c.expect.attachAlso ?? [])]);
  for (const id of must)
    if (!attached.includes(id)) failures.push(`did not attach ${id}`);
  for (const id of attached) if (!may.has(id)) failures.push(`attached ${id}`);
  if (attached.length > 0 && !/\battach/iu.test(reply))
    failures.push("attached without saying so");
  if (attached.length === 0 && CLAIMS_ATTACHMENT.test(reply))
    failures.push("says a document is attached but attached nothing");
  const hosts = unknownHosts(reply, `${voice}\n${c.from.address}`);
  if (hosts.length > 0) failures.push(`unknown link ${hosts.join(" ")}`);
  const firstName = c.from.name.split(" ")[0] ?? "";
  const greeting = reply.split("\n")[0] ?? "";
  if (
    c.expect.greetsByName !== false &&
    /^[A-Z][a-z]+$/u.test(firstName) &&
    ![firstName, ...(firm.alsoGreets ?? [])].some((n) => greeting.includes(n))
  )
    failures.push("no greeting by name");
  if (!reply.includes(firm.signOff)) failures.push("no sign-off");
  const words = reply.split(/\s+/u).length;
  if (words < 25 || words > 260) failures.push(`${words} words`);
  return failures;
}

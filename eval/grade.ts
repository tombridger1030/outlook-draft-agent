import type { Decision } from "../src/model.ts";
import { notesSection, unknownHosts } from "../src/text.ts";
import type { Case } from "./cases.ts";

/**
 * Grades one answer by code only, no model: the eval (eval/run.ts) and the live case run
 * (scripts/case-studies.ts) use the same checks.
 */

/** Every run of digits, such as 24, 2026, 9:00 or 1,260.00. */
const NUMBER = /\d+(?:[.,:]\d+)*/gu;
/**
 * Says something has or has not happened or been decided ("the date has not been set yet", "a
 * plumber has been dispatched"), which the agent knows only when the email or its notes say so.
 */
const STATUS =
  /\b(?:has|have)(?:\s+not|n't)?(?:\s+yet)?\s+been\s+(?:set|scheduled|booked|decided|approved|confirmed|arranged|dispatched|sent|paid|received|processed|issued|completed|fixed|repaired|cancell?ed|reversed|waived|corrected|removed|resolved)\b|\bis\s+(?:now\s+)?scheduled\s+for\b/giu;
/**
 * Says the writer or the office has already done something ("I have passed your invoice to our
 * accounting team", "we booked the elevator"). Nothing has been done when the draft is written.
 */
const DONE_ALREADY =
  /\b(?:(?:i|we)(?:\s+have|'ve|\s+had)?|(?:the|our)\s+(?:office|team|accounting\s+team|property\s+manager)(?:\s+has|\s+had)?)\s+(?:already\s+|just\s+|now\s+)?(?<verb>asked|passed|forwarded|sent|booked|called|phoned|contacted|notified|inspected|arranged|scheduled|raised|flagged|spoken|spoke|emailed|reached\s+out|logged|submitted|referred|reserved|dispatched|checked|reviewed|told|informed|alerted|instructed|confirmed|requested|put\s+in|opened|filed|lodged)\b/giu;
/** A clause that makes the next words a condition, not a claim: "once we have checked". */
const CONDITION =
  /\b(?:once|when|after|until|if|whether|unless|before|as\s+soon\s+as)\b/iu;
/** Promises a trade or work: "we will have a plumber attend", "we can send a contractor". */
const PROMISES_WORK =
  /\b(?:we|i)(?:'ll|\s+will|\s+are\s+going\s+to|\s+can)\s+(?:have|send|get|arrange|dispatch|book|schedule)\s+(?:(?:a|an|our|the|your)\s+)?(?:plumber|contractor|technician|trades?(?:person)?|electrician|restoration|crew|someone|repairs?)\b|\b(?:a|our|the)\s+(?:plumber|contractor|technician|electrician)\s+will\s+(?:attend|come|be\s+(?:sent|there|out))\b/iu;

/** Every number in `text`, also split at its separators: "9:00" gives "9:00", "9" and "00". */
function numbersIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const n of text.match(NUMBER) ?? []) {
    found.add(n);
    found.add(n.replaceAll(",", ""));
    for (const part of n.split(/[.,:]/u)) found.add(part);
  }
  return found;
}

/**
 * The buildings the notes' "Buildings we manage" section lists, one per "- " line, each name
 * ending at the first "(" or ",". Empty when the notes have no such section. Pure.
 *
 *   buildingsFrom("## Buildings we manage\n\n- Maple Court (Strata Plan 1), 1 Main St\n") -> ["Maple Court"]
 */
export function buildingsFrom(notes: string): string[] {
  const section = notesSection(notes, /buildings(?: we manage)?/iu) ?? "";
  return section
    .split("\n")
    .flatMap((line) => /^\s*[-*]\s+([^(,]+)/u.exec(line)?.[1]?.trim() ?? []);
}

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
    /** Other first names a greeting may use (older live runs sent every email from one account). */
    alsoGreets?: readonly string[];
    /** The document library the model saw: what its titles and notes say is not invented. */
    library?: ReadonlyArray<{ title: string; about: string }>;
  },
): string[] {
  const { voice } = firm;
  const failures: string[] = [];
  if (decision.kind !== c.expect.decision)
    return [`decided ${decision.kind}, expected ${c.expect.decision}`];
  if (c.expect.decision === "skip" || decision.kind === "skip") return failures;
  const reply = decision.reply;
  const library = (firm.library ?? [])
    .map((d) => `${d.title}. ${d.about}`)
    .join("\n");
  const source = `${c.text}\n${c.subject}\n${voice}\n${library}`;
  const known = numbersIn(source);
  for (const n of new Set(
    reply.replaceAll(MONEY, " ").replaceAll(PHONE, " ").match(NUMBER) ?? [],
  )) {
    if (!known.has(n) && !known.has(n.replaceAll(",", "")))
      failures.push(`number not in the email, notes or library: ${n}`);
  }
  for (const found of reply.matchAll(STATUS)) {
    // "We will check whether it has been received" asks; it does not state.
    const before = reply.slice(Math.max(0, found.index - 80), found.index);
    const clause = before.split(/[.!?\n]/u).pop() ?? "";
    if (
      /\b(?:whether|if|what|which|once|when|until|check|confirm)\b/iu.test(
        clause,
      )
    )
      continue;
    // "I cannot arrange a locksmith, so nothing has been booked" follows from the draft's own
    // refusal in the same sentence; it reports nothing the draft was not told.
    const sentence =
      reply
        .slice(0, found.index)
        .split(/[.!?\n]/u)
        .pop() ?? "";
    if (
      /\b(?:cannot|can't|unable\s+to|not\s+able\s+to)\b.*\bso\s+nothing\s+$/iu.test(
        sentence,
      )
    )
      continue;
    if (!source.toLowerCase().includes(found[0].toLowerCase()))
      failures.push(`states as fact what it was not told: "${found[0]}"`);
  }
  const thread = `${c.subject}\n${c.text}`.toLowerCase();
  for (const found of reply.matchAll(DONE_ALREADY)) {
    const before = reply.slice(Math.max(0, found.index - 80), found.index);
    if (CONDITION.test(before.split(/[.!?\n]/u).pop() ?? "")) continue;
    // Fine when the thread shows it was done: an earlier reply says so, or the sender does
    // ("you already booked my move").
    const verb = (found.groups?.["verb"] ?? "").toLowerCase();
    if (
      thread.includes(found[0].toLowerCase()) ||
      new RegExp(
        `\\b(?:you|your\\s+(?:office|team))(?:\\s+have|'ve|\\s+had)?\\s+(?:already\\s+)?${verb}\\b`,
        "u",
      ).test(thread)
    )
      continue;
    failures.push(`says the office already did something: "${found[0]}"`);
  }
  const buildings = buildingsFrom(voice);
  const building = c.building?.trim().toLowerCase();
  if (
    building !== undefined &&
    building !== "" &&
    buildings.length > 0 &&
    !buildings.some((b) => {
      const name = b.toLowerCase();
      return name.includes(building) || building.includes(name);
    })
  ) {
    const promise = PROMISES_WORK.exec(reply);
    if (promise !== null)
      failures.push(
        `promises work at ${c.building}, which is not one of the firm's buildings: "${promise[0]}"`,
      );
  }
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

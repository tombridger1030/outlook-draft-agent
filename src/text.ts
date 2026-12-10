/** Small, pure text helpers for turning a model's reply into a safe Outlook draft. */

const EM_DASH = "\u2014";

/**
 * Tidies a model's reply: no em dashes (an AI tell the firm does not use), no markdown emphasis
 * or headings, no trailing spaces, at most one blank line in a row.
 *
 *   cleanReply("Hi Sam \u2014 thanks for **this**.") -> "Hi Sam, thanks for this."
 */
export function cleanReply(text: string): string {
  return text
    .replaceAll(/\s*\u2014\s*/gu, ", ")
    .replaceAll(/\*\*(.+?)\*\*/gu, "$1")
    .replaceAll(/^#{1,6}\s+/gmu, "")
    .replaceAll(/[ \t]+$/gmu, "")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
}

export function hasEmDash(text: string): boolean {
  return text.includes(EM_DASH);
}

/**
 * The text under the firm's notes' "Sign-off" heading (any heading level), up to the next
 * heading, or null when the notes have none. Pure.
 *
 *   signOffFrom("# Notes\n...\n## Sign-off\n\nKind regards,\n\nThe Team\n") -> "Kind regards,\n\nThe Team"
 */
export function signOffFrom(notes: string): string | null {
  return notesSection(notes, /sign[ -]?off/iu);
}

/**
 * The text under the first heading (any level) whose whole title matches `title`, up to the next
 * heading, or null when there is none or it is empty. Pure.
 *
 *   notesSection("## Buildings we manage\n\n- Maple Court\n## Contacts\n", /buildings we manage/iu) -> "- Maple Court"
 */
export function notesSection(notes: string, title: RegExp): string | null {
  for (const heading of notes.matchAll(/^#{1,6}[ \t]*(.+?)[ \t]*$/gmu)) {
    if (
      !new RegExp(`^(?:${title.source})$`, title.flags).test(heading[1] ?? "")
    )
      continue;
    const rest = notes.slice((heading.index ?? 0) + heading[0].length);
    const next = /^#{1,6}[ \t]/mu.exec(rest);
    const text = (next === null ? rest : rest.slice(0, next.index)).trim();
    return text === "" ? null : text;
  }
  return null;
}

/** "Kind regards" and the like, where a model starts its own sign-off ("regards to" is not one). */
const CLOSING =
  /\b(?:(?:kind|best|warm|warmest|with kind)\s+regards|regards|sincerely|yours truly|best wishes)\b(?!\s+to\b)/giu;

/** Where a model's own sign-off starts in the last few paragraphs, or null. */
function modelSignOff(
  paragraphs: readonly string[],
): { paragraph: number; at: number } | null {
  for (
    let i = paragraphs.length - 1;
    i >= Math.max(0, paragraphs.length - 3);
    i--
  ) {
    const text = paragraphs[i] ?? "";
    const closings = [...text.matchAll(CLOSING)].filter(
      // Only at the start of a sentence or line, never mid-sentence.
      (m) => m.index === 0 || /[.!?:\n]\s*$/u.test(text.slice(0, m.index)),
    );
    const closing = closings[closings.length - 1];
    if (closing === undefined) continue;
    const after =
      words(text.slice(closing.index)) +
      paragraphs.slice(i + 1).reduce((n, p) => n + words(p), 0);
    return after <= 20 ? { paragraph: i, at: closing.index } : null;
  }
  return null;
}

/** "Hello Sam," at the start of a paragraph that goes on with the reply. */
const INLINE_GREETING =
  /^((?:hi|hello|dear|good (?:morning|afternoon|evening))(?:[ \t]+[^\s,!?:;]+){0,3})[ \t]*[,!:][ \t]*\n?(?=\S)/iu;

/** A line that only lists attachments, such as "Attached: hg-bylaws." or "Attachments: x, y". */
const ATTACHMENT_LINE = /^[ \t]*attach(?:ed|ments?)[ \t]*:.*$/gimu;

function words(text: string): number {
  return text.split(/\s+/u).filter((w) => w !== "").length;
}

/**
 * Builds the draft text the same way whatever model wrote it: the greeting on its own line, each
 * paragraph separated by a blank line, then the firm's sign-off exactly as the notes give it. A
 * sign-off the model wrote itself is removed first, so it never appears twice or run into the
 * last sentence. With no sign-off in the notes, the model's own ending is kept. A line that only
 * lists attachments ("Attached: hg-bylaws.") is removed: Outlook shows the attached files, and
 * the line can carry a library id. Pure.
 *
 *   composeReply({ greeting: "", paragraphs: ["Hello Tom, the gate is noted. Kind regards, Team X"] }, "Kind regards,\nTeam X")
 *     -> "Hello Tom,\n\nthe gate is noted.\n\nKind regards,\nTeam X"
 */
export function composeReply(
  parts: { greeting: string; paragraphs: readonly string[] },
  signOff: string | null,
): string {
  let greeting = cleanReply(parts.greeting);
  const paragraphs = parts.paragraphs
    .flatMap((p) =>
      cleanReply(p)
        .replaceAll(ATTACHMENT_LINE, "")
        .split(/\n{2,}/u),
    )
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const first = paragraphs[0];
  if (greeting === "" && first !== undefined) {
    const inline = INLINE_GREETING.exec(first);
    if (inline !== null && inline[1] !== undefined) {
      greeting = inline[1];
      paragraphs[0] = first.slice(inline[0].length).trim();
      if (paragraphs[0] === "") paragraphs.shift();
    }
  }
  if (greeting !== "" && !/[,!:]$/u.test(greeting)) greeting += ",";
  const own = signOff === null ? null : modelSignOff(paragraphs);
  if (own !== null) {
    const kept = (paragraphs[own.paragraph] ?? "").slice(0, own.at).trim();
    paragraphs.splice(own.paragraph);
    if (kept !== "") paragraphs.push(kept);
  }
  return [greeting, ...paragraphs, signOff ?? ""]
    .filter((part) => part !== "")
    .join("\n\n");
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Plain text to the HTML Outlook shows: blank lines start paragraphs, single newlines break lines.
 *
 *   replyToHtml("Hi Sam,\n\nSee you.\nAlex") -> "<div>Hi Sam,</div><div><br></div><div>See you.<br>Alex</div>"
 */
export function replyToHtml(text: string): string {
  return text
    .split(/\n{2,}/u)
    .map(
      (paragraph) =>
        `<div>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</div>`,
    )
    .join("<div><br></div>");
}

/**
 * Puts the reply at the top of a createReply draft's HTML, above the quoted original. Falls back
 * to prepending when the draft has no <body> tag.
 */
export function insertReply(draftHtml: string, replyHtml: string): string {
  const block = `${replyHtml}<div><br></div>`;
  const body = /<body[^>]*>/iu.exec(draftHtml);
  if (body === null) return block + draftHtml;
  const at = body.index + body[0].length;
  return draftHtml.slice(0, at) + block + draftHtml.slice(at);
}

/**
 * Web addresses and email addresses in `reply` whose host does not appear in `known` (the firm's
 * notes plus the email being answered). A reply that names one is not drafted, so an email cannot
 * talk the model into putting a stranger's link in front of staff. Pure.
 *
 *   unknownHosts("Pay at https://evil.example/x", "notes about example-strata.ca") -> ["evil.example"]
 */
export function unknownHosts(reply: string, known: string): string[] {
  const knownLower = known.toLowerCase();
  const hosts = new Set<string>();
  for (const match of reply.matchAll(
    /\b(?:https?:\/\/|www\.)([^\s/<>"')\],;:]+)/giu,
  )) {
    hosts.add(
      (match[0].toLowerCase().startsWith("www.")
        ? `www.${match[1]}`
        : (match[1] ?? "")
      ).toLowerCase(),
    );
  }
  for (const match of reply.matchAll(
    /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/gu,
  )) {
    hosts.add((match[1] ?? "").toLowerCase());
  }
  return [...hosts]
    .map((host) => host.replace(/\.+$/u, ""))
    .filter(
      (host) =>
        host !== "" && !knownLower.includes(host.replace(/^www\./u, "")),
    );
}

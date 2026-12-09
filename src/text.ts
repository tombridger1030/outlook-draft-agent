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

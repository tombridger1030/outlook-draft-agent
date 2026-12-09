import type { InboxEmail } from "./mailbox.ts";

/**
 * Why an email needs no drafted reply, decided by rules alone before any model is asked, or null
 * when a model should look at it. Cheap, and covers most machine-sent mail. Pure.
 *
 *   ruleSkip({ ...email, from: { name: "", address: "no-reply@bank.example" } }, "me@firm.example") -> "no_reply_sender"
 */
export function ruleSkip(email: InboxEmail, mailbox: string): string | null {
  if (email.isDraft) return "draft";
  if (email.kind === "meeting") return "meeting";
  const address = email.from?.address.toLowerCase() ?? "";
  if (address === "") return "no_sender";
  if (address === mailbox.toLowerCase()) return "from_self";
  const local = address.split("@")[0] ?? "";
  if (
    /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?|alerts?)\b/u.test(
      local,
    )
  ) {
    return "no_reply_sender";
  }
  if (local.includes("noreply") || local.includes("donotreply"))
    return "no_reply_sender";
  const autoSubmitted = email.headers["auto-submitted"];
  if (
    autoSubmitted !== undefined &&
    autoSubmitted.trim().toLowerCase() !== "no"
  )
    return "auto_submitted";
  if (
    /^(bulk|list|junk|auto_reply)$/iu.test(
      email.headers.precedence?.trim() ?? "",
    )
  )
    return "bulk";
  if (
    email.headers["list-unsubscribe"] !== undefined ||
    email.headers["list-id"] !== undefined
  ) {
    return "mailing_list";
  }
  if (
    /^(automatic reply|auto(matic)?[- ]?reply|out of office|undeliverable|delivery status notification|accepted|declined|tentative)\b/iu.test(
      email.subject.trim(),
    )
  ) {
    return "auto_reply";
  }
  return null;
}

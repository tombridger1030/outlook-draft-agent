import type { Graph } from "./graph.ts";
import { attachmentOf, type LibraryEntry } from "./library.ts";
import {
  conversationState,
  type InboxEmail,
  listInbox,
  markHandled,
  readEmail,
  saveDraft,
} from "./mailbox.ts";
import { BadAnswer, type Decision, type Usage } from "./model.ts";
import { unknownHosts } from "./text.ts";
import { ruleSkip } from "./triage.ts";

export type Log = (event: string, fields?: Record<string, unknown>) => void;

export type AgentSettings = {
  lookbackHours: number;
  category: string;
  /**
   * A second category for a draft that attaches a document about one owner's unit (a library
   * entry with checkOwner), so the reviewer checks the sender owns that unit before sending.
   */
  ownerCheckCategory: string;
  voice: string;
  /** Documents a reply may attach. */
  library: readonly LibraryEntry[];
  /** Windows time zone name for the quoted original's "Sent:" line; null keeps UTC. */
  timeZone: string | null;
  /** Log what would happen without writing drafts or markers. */
  dryRun: boolean;
};

export type Decide = (
  email: InboxEmail,
) => Promise<{ decision: Decision; usage: Usage }>;

/** Unusable model answers an email gets before the agent marks it failed and leaves it to a person. */
const MAX_TRIES = 3;

export type Agent = {
  runOnce(
    now?: Date,
  ): Promise<{ drafted: number; skipped: number; failed: number }>;
};

export function createAgent(
  graph: Graph,
  decide: Decide,
  settings: AgentSettings,
  log: Log,
): Agent {
  const tries = new Map<string, number>();

  async function mark(email: { id: string }, value: string): Promise<void> {
    if (!settings.dryRun) await markHandled(graph, email.id, value);
  }

  async function handle(email: InboxEmail): Promise<"drafted" | "skipped"> {
    const short = email.id.slice(-12);
    const rule = ruleSkip(email, graph.mailbox);
    if (rule !== null) {
      await mark(email, `skipped:${rule}`);
      log("skipped", { email: short, why: rule });
      return "skipped";
    }
    const state = await conversationState(graph, email, settings.category);
    if (state !== "open") {
      await mark(email, `skipped:${state}`);
      log("skipped", { email: short, why: state });
      return "skipped";
    }
    const { decision, usage } = await decide(email);
    if (decision.kind === "skip") {
      await mark(email, `skipped:model:${decision.category}`);
      log("skipped", {
        email: short,
        why: "model",
        category: decision.category,
        reason: decision.reason,
        ...usage,
      });
      return "skipped";
    }
    const strangers = unknownHosts(
      decision.reply,
      `${settings.voice}\n${email.from?.address ?? ""}`,
    );
    if (strangers.length > 0) {
      await mark(email, "skipped:unknown_link");
      log("skipped", { email: short, why: "unknown_link", hosts: strangers });
      return "skipped";
    }
    if (settings.dryRun) {
      log("would_draft", {
        email: short,
        category: decision.category,
        reply: decision.reply,
        attachments: decision.attachments,
        ...usage,
      });
      return "drafted";
    }
    // parseDecision accepts only ids in the library, so every id is found here.
    const documents = settings.library.filter((d) =>
      decision.attachments.includes(d.id),
    );
    // A note in the body would go out with the reply unless the reviewer deleted it (Outlook has
    // no built-in way to drop it on send), so the ownership check is a category on the draft.
    const categories = documents.some((d) => d.checkOwner)
      ? [settings.category, settings.ownerCheckCategory]
      : [settings.category];
    const draft = await saveDraft(graph, email, decision.reply, categories, {
      timeZone: settings.timeZone,
      attachments: documents.map(attachmentOf),
    });
    await mark(email, `drafted:${decision.category}`);
    log("drafted", {
      email: short,
      draft: draft.id.slice(-12),
      category: decision.category,
      to: draft.to.length,
      attachments: decision.attachments,
      categories,
      ...usage,
    });
    return "drafted";
  }

  return {
    async runOnce(now = new Date()) {
      const since = new Date(
        now.getTime() - settings.lookbackHours * 3_600_000,
      );
      // The listing is light and covers the whole window; only new emails are read in full.
      const fresh = (await listInbox(graph, since)).filter(
        (e) => e.handled === null,
      );
      const result = { drafted: 0, skipped: 0, failed: 0 };
      // Oldest first, so replies are drafted in the order people wrote.
      for (const email of fresh) {
        try {
          const full = await readEmail(graph, email.id);
          if (full === null) continue;
          result[await handle(full)] += 1;
          tries.delete(email.id);
        } catch (error) {
          result.failed += 1;
          // Only an unusable answer about this email counts toward giving up. An outage (Graph,
          // the model provider, the network) is retried on every poll while the email is new.
          const count =
            error instanceof BadAnswer ? (tries.get(email.id) ?? 0) + 1 : 0;
          if (count > 0) tries.set(email.id, count);
          const message =
            error instanceof Error ? error.message : String(error);
          log("failed", {
            email: email.id.slice(-12),
            attempt: count,
            error: message,
          });
          if (count >= MAX_TRIES) {
            tries.delete(email.id);
            await mark(email, "failed").catch(() => undefined);
            log("gave_up", { email: email.id.slice(-12), after: count });
          }
        }
      }
      return result;
    },
  };
}

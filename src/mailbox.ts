import { type Graph, readString } from "./graph.ts";
import { insertReply, replyToHtml } from "./text.ts";

/**
 * A hidden MAPI property the agent sets on each email it has handled, so it never handles one
 * twice and a draft a person deleted is not written again. Outlook does not show it. The GUID is a
 * fixed namespace for this project, not a secret.
 */
export const MARKER =
  "String {6f1c2a9e-3b7d-4e58-9a40-c2d81f5e7b36} Name OutlookDraftAgentHandled";

export type Person = { name: string; address: string };

export type InboxEmail = {
  id: string;
  conversationId: string;
  receivedAt: string;
  subject: string;
  from: Person | null;
  to: Person[];
  cc: Person[];
  /** The body as plain text, as Graph renders it. Someone else's words. */
  text: string;
  /** Internet headers, names lower-cased. */
  headers: Record<string, string>;
  isDraft: boolean;
  /** "meeting" for invitations and responses, which never get a drafted reply. */
  kind: "message" | "meeting";
  /** The marker's value when the agent handled this email before, otherwise null. */
  handled: string | null;
};

/** An Inbox email as the listing sees it: just enough to tell whether it is new. */
export type InboxEntry = {
  id: string;
  receivedAt: string;
  /** The marker's value when the agent handled this email before, otherwise null. */
  handled: string | null;
};

const MARKER_EXPAND = `singleValueExtendedProperties($filter=id eq '${MARKER}')`;

/**
 * Every Inbox email received at or after `since`, oldest first, with only its id, time and marker.
 * It follows Graph's next-page links through the whole window, so a burst of new email can never
 * push older unhandled email out of view.
 */
export async function listInbox(
  graph: Graph,
  since: Date,
  pageSize = 100,
): Promise<InboxEntry[]> {
  const entries = new Map<string, InboxEntry>();
  for await (const page of pages(
    graph,
    `/users/${graph.mailbox}/mailFolders/inbox/messages`,
    {
      $filter: `receivedDateTime ge ${since.toISOString()}`,
      $orderby: "receivedDateTime asc",
      $top: String(pageSize),
      $select: "id,receivedDateTime",
      $expand: MARKER_EXPAND,
    },
  )) {
    for (const item of page) {
      const id = readString(item, "id");
      const receivedAt = readString(item, "receivedDateTime");
      // An email can show up on two pages if mail is moved while paging; keep it once.
      if (id !== null && receivedAt !== null && !entries.has(id))
        entries.set(id, { id, receivedAt, handled: markerOf(item) });
    }
  }
  return [...entries.values()];
}

/** One email in full (body as plain text, headers, marker), or null if Graph's answer lacks an id. */
export async function readEmail(
  graph: Graph,
  id: string,
): Promise<InboxEmail | null> {
  const json = await graph.call({
    method: "GET",
    path: `/users/${graph.mailbox}/messages/${id}`,
    query: {
      $select:
        "id,conversationId,receivedDateTime,subject,from,toRecipients,ccRecipients,body,internetMessageHeaders,isDraft",
      $expand: MARKER_EXPAND,
    },
    headers: { Prefer: 'outlook.body-content-type="text"' },
  });
  return toInboxEmail(json);
}

/** Every Inbox email received at or after `since`, in full, oldest first. For scripts. */
export async function readInbox(
  graph: Graph,
  since: Date,
): Promise<InboxEmail[]> {
  const emails: InboxEmail[] = [];
  for (const entry of await listInbox(graph, since)) {
    const email = await readEmail(graph, entry.id);
    if (email !== null) emails.push(email);
  }
  return emails;
}

/**
 * The pages of a Graph list, following @odata.nextLink. Graph may write the path differently in
 * the link (the Inbox as mailFolders('inbox')), which the guard in graph.ts refuses, so each next
 * page is asked for on the original path with the link's query, which carries the paging.
 */
async function* pages(
  graph: Graph,
  path: string,
  query: Record<string, string>,
): AsyncGenerator<unknown[]> {
  let next: Record<string, string> | null = query;
  while (next !== null) {
    const json = await graph.call({ method: "GET", path, query: next });
    yield list(json);
    const link = readString(json, "@odata.nextLink");
    if (link === null) return;
    const url = new URL(link);
    if (url.origin !== "https://graph.microsoft.com")
      throw new Error(`Graph's next-page link points to ${url.origin}`);
    const following = Object.fromEntries(url.searchParams);
    if (JSON.stringify(following) === JSON.stringify(next))
      throw new Error("Graph's next-page link repeats the page it came from");
    next = following;
  }
}

export type ConversationState = "open" | "answered" | "drafted";

/**
 * Whether the email still needs a draft: "drafted" when a draft carrying `category` is already in
 * its conversation (so a crash between drafting and marking never doubles up), "answered" when
 * the mailbox has sent anything in the conversation after the email arrived, otherwise "open".
 */
export async function conversationState(
  graph: Graph,
  email: InboxEmail,
  category: string,
): Promise<ConversationState> {
  // Every page: in a long conversation, our draft can be on any of them.
  const conversation = pages(graph, `/users/${graph.mailbox}/messages`, {
    $filter: `conversationId eq '${email.conversationId.replaceAll("'", "''")}'`,
    $select: "id,isDraft,categories,from,sentDateTime",
    $top: "50",
  });
  let answered = false;
  for await (const page of conversation) {
    for (const item of page) {
      const isDraft = (item as { isDraft?: unknown }).isDraft === true;
      const categories = (item as { categories?: unknown }).categories;
      if (isDraft && Array.isArray(categories) && categories.includes(category))
        return "drafted";
      const from = person((item as { from?: unknown }).from);
      const sentAt = readString(item, "sentDateTime");
      if (
        !isDraft &&
        from !== null &&
        from.address.toLowerCase() === graph.mailbox.toLowerCase() &&
        sentAt !== null &&
        sentAt > email.receivedAt
      ) {
        answered = true;
      }
    }
  }
  return answered ? "answered" : "open";
}

/** A file to add to a draft, in Graph's fileAttachment shape. */
export type FileAttachment = {
  "@odata.type": "#microsoft.graph.fileAttachment";
  name: string;
  contentType: string;
  contentBytes: string;
};

/**
 * Saves `reply` as a draft reply to `email` in the mailbox's own Drafts: Graph's createReply makes
 * a threaded draft addressed to the sender (or their Reply-To) with the original quoted below,
 * and the reply text goes above the quote. Files in `attachments` are added to the draft. With a
 * `timeZone` (a Windows time zone name such as "Pacific Standard Time"), the quoted original's
 * "Sent:" line is in that zone instead of UTC. The categories are set last, so a draft carrying
 * them is complete. Returns the draft's id. Never sends.
 */
export async function saveDraft(
  graph: Graph,
  email: InboxEmail,
  reply: string,
  categories: readonly string[],
  extras: {
    timeZone?: string | null;
    attachments?: readonly FileAttachment[];
  } = {},
): Promise<{ id: string; to: string[] }> {
  const created = await graph.call({
    method: "POST",
    path: `/users/${graph.mailbox}/messages/${email.id}/createReply`,
    body: {},
    ...(extras.timeZone
      ? { headers: { Prefer: `outlook.timezone="${extras.timeZone}"` } }
      : {}),
  });
  const id = readString(created, "id");
  if (id === null) throw new Error("createReply answered without a draft id");
  const quoted =
    readString((created as { body?: unknown }).body, "content") ?? "";
  for (const file of extras.attachments ?? []) {
    await graph.call({
      method: "POST",
      path: `/users/${graph.mailbox}/messages/${id}/attachments`,
      body: file,
    });
  }
  const updated = await graph.call({
    method: "PATCH",
    path: `/users/${graph.mailbox}/messages/${id}`,
    body: {
      body: {
        contentType: "html",
        content: insertReply(quoted, replyToHtml(reply)),
      },
      categories,
    },
  });
  if ((updated as { isDraft?: unknown }).isDraft !== true) {
    throw new Error("the saved reply is not a draft");
  }
  const to = people((updated as { toRecipients?: unknown }).toRecipients).map(
    (p) => p.address,
  );
  return { id, to };
}

/** Sets the hidden marker on an email the agent has handled, with what it did. */
export async function markHandled(
  graph: Graph,
  emailId: string,
  value: string,
): Promise<void> {
  await graph.call({
    method: "PATCH",
    path: `/users/${graph.mailbox}/messages/${emailId}`,
    body: { singleValueExtendedProperties: [{ id: MARKER, value }] },
  });
}

function list(json: unknown): unknown[] {
  const value = (json as { value?: unknown } | null)?.value;
  return Array.isArray(value) ? value : [];
}

function person(value: unknown): Person | null {
  const address = readString(
    (value as { emailAddress?: unknown } | null)?.emailAddress,
    "address",
  );
  if (address === null) return null;
  const name =
    readString((value as { emailAddress?: unknown }).emailAddress, "name") ??
    "";
  return { name, address };
}

function people(value: unknown): Person[] {
  return Array.isArray(value) ? value.flatMap((v) => person(v) ?? []) : [];
}

function toInboxEmail(item: unknown): InboxEmail | null {
  const id = readString(item, "id");
  const conversationId = readString(item, "conversationId");
  const receivedAt = readString(item, "receivedDateTime");
  if (id === null || conversationId === null || receivedAt === null)
    return null;
  const headers: Record<string, string> = {};
  const rawHeaders = (item as { internetMessageHeaders?: unknown })
    .internetMessageHeaders;
  if (Array.isArray(rawHeaders)) {
    for (const header of rawHeaders) {
      const name = readString(header, "name");
      const value = readString(header, "value");
      if (name !== null && value !== null) headers[name.toLowerCase()] = value;
    }
  }
  const type = readString(item, "@odata.type") ?? "";
  return {
    id,
    conversationId,
    receivedAt,
    subject: readString(item, "subject") ?? "",
    from: person((item as { from?: unknown }).from),
    to: people((item as { toRecipients?: unknown }).toRecipients),
    cc: people((item as { ccRecipients?: unknown }).ccRecipients),
    text: readString((item as { body?: unknown }).body, "content") ?? "",
    headers,
    isDraft: (item as { isDraft?: unknown }).isDraft === true,
    kind: type.toLowerCase().includes("eventmessage") ? "meeting" : "message",
    handled: markerOf(item),
  };
}

function markerOf(item: unknown): string | null {
  const properties = (item as { singleValueExtendedProperties?: unknown })
    .singleValueExtendedProperties;
  const marker = Array.isArray(properties)
    ? properties.find(
        (p) => readString(p, "id")?.toLowerCase() === MARKER.toLowerCase(),
      )
    : undefined;
  return marker === undefined ? null : readString(marker, "value");
}

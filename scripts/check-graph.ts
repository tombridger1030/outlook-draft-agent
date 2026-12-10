/**
 * Proves the Microsoft side works, with no AI model: reads the Inbox, saves one test reply draft
 * through the same code the agent uses, finds it again the way the agent does, then deletes that
 * one test draft and checks Sent Items did not change. Prints no email text or subjects.
 *
 *   node --env-file=$HOME/.config/outlook-draft-agent/env.local scripts/check-graph.ts
 *
 * The delete below is the only one in this repo and lives outside the agent: it removes only the
 * draft this script saved a moment earlier, after checking it is still a draft with the test
 * category. The agent itself cannot delete (src/graph.ts refuses it).
 */
import { GraphRefused, graphClient, readString } from "../src/graph.ts";
import { listInbox, readEmail, saveDraft } from "../src/mailbox.ts";

const TEST_CATEGORY = "AI draft setup check";

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (value === undefined || value === "")
    throw new Error(`${name} is not set`);
  return value;
}

const login = {
  tenantId: env("MS_TENANT_ID"),
  clientId: env("MS_CLIENT_ID"),
  clientSecret: env("MS_CLIENT_SECRET"),
  mailbox: env("MAILBOX"),
};
const mailbox = login.mailbox;
const graph = graphClient(login);
const say = (step: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ step, ...fields }));

// Outside the agent's guard, for the read-only folder counts and the one cleanup delete.
async function raw(method: "GET" | "DELETE", path: string): Promise<unknown> {
  const tokenResponse = await fetch(
    `https://login.microsoftonline.com/${login.tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: login.clientId,
        client_secret: login.clientSecret,
        scope: "https://graph.microsoft.com/.default",
      }),
    },
  );
  const token = readString(await tokenResponse.json(), "access_token");
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok)
    throw new Error(
      `${method} ${path.split("?")[0]} answered ${response.status}`,
    );
  return response.status === 204 ? null : response.json();
}

const totalItems = async (folder: string) =>
  (await raw(
    "GET",
    `/users/${mailbox}/mailFolders/${folder}?$select=totalItemCount`,
  )) as { totalItemCount: number };

// 1. The agent's own client refuses to send, before anything reaches Microsoft.
try {
  await graph.call({
    method: "POST",
    path: `/users/${mailbox}/messages/AAk=/send`,
    body: {},
  });
  throw new Error("the guard let a send through");
} catch (error) {
  if (!(error instanceof GraphRefused)) throw error;
  say("send refused by the agent's guard", { message: error.message });
}

const sentBefore = (await totalItems("sentitems")).totalItemCount;
const draftsBefore = (await totalItems("drafts")).totalItemCount;
say("folders before", { sentItems: sentBefore, drafts: draftsBefore });

// 2. Read the Inbox the way the agent does.
const listed = await listInbox(graph, new Date(Date.now() - 30 * 86_400_000));
const inbox = [];
for (const entry of listed.slice(-10).reverse()) {
  const email = await readEmail(graph, entry.id);
  if (email !== null) inbox.push(email);
}
say("inbox read", {
  emailsInLast30Days: listed.length,
  newestReceivedAt: listed.at(-1)?.receivedAt ?? null,
  senderDomainsOfNewest10: [
    ...new Set(inbox.map((e) => e.from?.address.split("@")[1] ?? "none")),
  ],
  alreadyHandledByAgent: listed.filter((e) => e.handled !== null).length,
});
const target = inbox.find(
  (e) => e.kind === "message" && !e.isDraft && e.from !== null,
);
if (target === undefined)
  throw new Error(
    "no email in the Inbox to reply to; send one to the mailbox first",
  );

// 3. Save one test reply draft with the agent's own code.
const draft = await saveDraft(
  graph,
  target,
  "This is a test draft written by the outlook-draft-agent setup check.\n\nIt is deleted again a few seconds later.",
  [TEST_CATEGORY],
);
say("test draft saved", {
  draft: draft.id.slice(-12),
  recipients: draft.to.length,
  recipientIsTheSender: draft.to
    .map((a) => a.toLowerCase())
    .includes(target.from?.address.toLowerCase() ?? ""),
});

// 4. Find it the way the agent checks a conversation.
const draftsFolder = readString(
  await raw("GET", `/users/${mailbox}/mailFolders/drafts?$select=id`),
  "id",
);
const conversation = (await graph.call({
  method: "GET",
  path: `/users/${mailbox}/messages`,
  query: {
    $filter: `conversationId eq '${target.conversationId.replaceAll("'", "''")}'`,
    $select: "id,isDraft,categories,parentFolderId",
  },
})) as {
  value: Array<{
    id: string;
    isDraft: boolean;
    categories: string[];
    parentFolderId: string;
  }>;
};
const found = conversation.value.find((m) => m.id === draft.id);
say("test draft found in its conversation", {
  found: found !== undefined,
  isDraft: found?.isDraft ?? null,
  inDraftsFolder: found?.parentFolderId === draftsFolder,
  categories: found?.categories ?? null,
  sameConversationAsEmail: found !== undefined,
});
if (
  found === undefined ||
  !found.isDraft ||
  !found.categories.includes(TEST_CATEGORY)
) {
  throw new Error(
    "the test draft is not what this script saved; nothing deleted",
  );
}

// 5. Remove the test draft, and only it.
await raw("DELETE", `/users/${mailbox}/messages/${found.id}`);
const after = (await graph.call({
  method: "GET",
  path: `/users/${mailbox}/messages`,
  query: {
    $filter: `conversationId eq '${target.conversationId.replaceAll("'", "''")}'`,
    $select: "id",
  },
})) as { value: Array<{ id: string }> };
const sentAfter = (await totalItems("sentitems")).totalItemCount;
const draftsAfter = (await totalItems("drafts")).totalItemCount;
say("test draft deleted", {
  stillThere: after.value.some((m) => m.id === found.id),
});
say("folders after", {
  sentItems: sentAfter,
  drafts: draftsAfter,
  sentItemsUnchanged: sentAfter === sentBefore,
});

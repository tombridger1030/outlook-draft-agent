import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Test tooling, not part of the agent: sends each live case email from its own sender, as real
 * mail, so a draft never sees one account signing with many names.
 *
 *   setup  Creates one shared mailbox per case sender in the test tenant (shared mailboxes need no
 *          licence), puts them in an Entra administrative unit, and makes a separate "case sender"
 *          app that may send mail only as that unit's members, through Exchange Online's RBAC for
 *          Applications. The app has no Microsoft Graph permission of its own, so it cannot send
 *          as anyone else. The agent's app never gets Mail.Send. Needs the Azure CLI signed in as
 *          an Exchange administrator of the test tenant. Creates only what is missing, so it is
 *          safe to run again. On a new tenant Exchange can refuse the scoped role for some hours
 *          after Enable-OrganizationCustomization (which cannot be undone); run it again later.
 *   send   Sends each case's email from its sender's mailbox to MAILBOX. With --only <case id> it
 *          sends that one case, for a first test send.
 *
 *   node --env-file=$HOME/.config/outlook-draft-agent/env.local scripts/case-senders.ts setup cases.json...
 *   node --env-file=$HOME/.config/outlook-draft-agent/env.local scripts/case-senders.ts send cases.json... [--only id]
 *
 * A case file is the JSON list scripts/case-studies.ts reads; only id, subject, senderName and text
 * are used here. The sender app's login is kept in ~/.config/outlook-draft-agent/case-sender.env.
 */

type SentCase = {
  id: string;
  subject: string;
  senderName: string;
  text: string;
};

/** The Entra administrative unit that holds the sender mailboxes: the app's whole reach. */
const UNIT = "Outlook Draft Agent case senders";
const APP = "Outlook Draft Agent case sender";
const ASSIGNMENT = "Outlook Draft Agent case sender Mail.Send";
const LOGIN_FILE = join(
  homedir(),
  ".config",
  "outlook-draft-agent",
  "case-sender.env",
);

const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "")
    throw new Error(`${name} is not set`);
  return value;
};

/**
 * The address a sender's mailbox gets: "Liam O'Connor" -> liam.oconnor@<domain>. Pure.
 */
function senderAddress(name: string, domain: string): string {
  const local = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z\s.-]/gu, "")
    .trim()
    .split(/[\s.-]+/u)
    .filter((part) => part !== "")
    .join(".");
  if (local === "") throw new Error(`no address can be made from "${name}"`);
  return `${local}@${domain}`;
}

const args = process.argv.slice(2);
const command = args[0];
const onlyAt = args.indexOf("--only");
const only = onlyAt === -1 ? undefined : args[onlyAt + 1];
const files = args
  .slice(1)
  .filter((_, i) => onlyAt === -1 || (i + 1 !== onlyAt && i !== onlyAt));
if (
  (command !== "setup" && command !== "send") ||
  files.length === 0 ||
  (onlyAt !== -1 && only === undefined)
) {
  console.error("Usage: see the comment at the top of scripts/case-senders.ts");
  process.exit(1);
}
const mailbox = env("MAILBOX");
const domain = mailbox.split("@")[1] ?? "";
const tenantId = env("MS_TENANT_ID");
const cases = files.flatMap(
  (file) => JSON.parse(readFileSync(file, "utf8")) as SentCase[],
);
const senders = [...new Set(cases.map((c) => c.senderName))].map((name) =>
  senderAddress(name, domain),
);

const az = (...azArgs: string[]): string =>
  execFileSync("az", azArgs, { encoding: "utf8" }).trim();

/** A Microsoft Graph call with the Azure CLI's own sign-in. */
function graphCall(
  method: string,
  path: string,
  body?: unknown,
): Record<string, unknown> {
  const azArgs = [
    "rest",
    "--method",
    method,
    "--url",
    `https://graph.microsoft.com/v1.0${path}`,
  ];
  if (body !== undefined)
    azArgs.push(
      "--headers",
      "Content-Type=application/json",
      "--body",
      JSON.stringify(body),
    );
  const out = az(...azArgs);
  return out === "" ? {} : (JSON.parse(out) as Record<string, unknown>);
}

/** Runs one Exchange Online cmdlet through the admin endpoint the ExchangeOnlineManagement module uses. */
async function exo(
  token: string,
  cmdlet: string,
  parameters: Record<string, unknown>,
): Promise<Array<Record<string, unknown>>> {
  const response = await fetch(
    `https://outlook.office365.com/adminapi/beta/${tenantId}/InvokeCommand`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-anchormailbox": `UPN:${az("account", "show", "--query", "user.name", "-o", "tsv")}`,
      },
      body: JSON.stringify({
        CmdletInput: { CmdletName: cmdlet, Parameters: parameters },
      }),
    },
  );
  const json = (await response.json().catch(() => null)) as {
    value?: Array<Record<string, unknown>>;
    error?: { message?: string; details?: Array<{ message?: string }> };
  } | null;
  if (!response.ok) {
    // The useful text is in the details, as "<id>|<exception type>|<message>".
    const detail =
      json?.error?.details?.[0]?.message?.split("|").pop() ??
      json?.error?.message ??
      "no detail";
    throw new Error(`${cmdlet} failed (${response.status}): ${detail}`);
  }
  return json?.value ?? [];
}

/** A Get- cmdlet's results, or none when Exchange answers that nothing matched (it fails then). */
async function found(
  token: string,
  cmdlet: string,
  parameters: Record<string, unknown>,
): Promise<Array<Record<string, unknown>>> {
  try {
    return await exo(token, cmdlet, parameters);
  } catch (error) {
    if (/couldn't be found|not found|doesn't exist/iu.test(String(error)))
      return [];
    throw error;
  }
}

const exists = async (
  token: string,
  cmdlet: string,
  identity: string,
): Promise<boolean> =>
  (await found(token, cmdlet, { Identity: identity })).length > 0;

/** Checks the Azure CLI is in the test tenant and returns an Exchange Online admin token. */
function exchangeToken(): string {
  const tenant = az("account", "show", "--query", "tenantId", "-o", "tsv");
  if (tenant !== tenantId)
    throw new Error(
      `the Azure CLI is signed in to tenant ${tenant}, not the test tenant ${tenantId}`,
    );
  return az(
    "account",
    "get-access-token",
    "--resource",
    "https://outlook.office365.com",
    "--query",
    "accessToken",
    "-o",
    "tsv",
  );
}

async function ensureMailboxes(token: string): Promise<void> {
  for (const name of [...new Set(cases.map((c) => c.senderName))]) {
    const address = senderAddress(name, domain);
    if (!(await exists(token, "Get-Mailbox", address))) {
      await exo(token, "New-Mailbox", {
        Shared: true,
        Name: name,
        DisplayName: name,
        Alias: address.split("@")[0],
        PrimarySmtpAddress: address,
      });
      console.log(`created shared mailbox ${name} <${address}>`);
    }
  }
}

/** The sender app and its service principal, created if missing. */
function ensureApp(): { appId: string; objectId: string } {
  let appId = az(
    "ad",
    "app",
    "list",
    "--display-name",
    APP,
    "--query",
    "[0].appId",
    "-o",
    "tsv",
  );
  if (appId === "") {
    appId = az(
      "ad",
      "app",
      "create",
      "--display-name",
      APP,
      "--sign-in-audience",
      "AzureADMyOrg",
      "--query",
      "appId",
      "-o",
      "tsv",
    );
    console.log(`created app "${APP}" (no Graph permissions)`);
  }
  let objectId = az(
    "ad",
    "sp",
    "list",
    "--filter",
    `appId eq '${appId}'`,
    "--query",
    "[0].id",
    "-o",
    "tsv",
  );
  if (objectId === "")
    objectId = az(
      "ad",
      "sp",
      "create",
      "--id",
      appId,
      "--query",
      "id",
      "-o",
      "tsv",
    );
  return { appId, objectId };
}

/** Saves a new secret for the app straight to LOGIN_FILE, unless it already holds one. */
function saveLogin(appId: string): void {
  const saved = existsSync(LOGIN_FILE) ? readFileSync(LOGIN_FILE, "utf8") : "";
  if (saved.includes(`CASE_SENDER_CLIENT_ID=${appId}`)) return;
  // The secret goes straight to the file and is never printed.
  const secret = az(
    "ad",
    "app",
    "credential",
    "reset",
    "--id",
    appId,
    "--append",
    "--display-name",
    "case sender",
    "--years",
    "1",
    "--query",
    "password",
    "-o",
    "tsv",
  );
  writeFileSync(
    LOGIN_FILE,
    `CASE_SENDER_CLIENT_ID=${appId}\nCASE_SENDER_CLIENT_SECRET=${secret}\n`,
    { mode: 0o600 },
  );
  chmodSync(LOGIN_FILE, 0o600);
  console.log(`saved the app's login to ${LOGIN_FILE}`);
}

async function setup(): Promise<void> {
  const token = exchangeToken();
  await ensureMailboxes(token);

  // The app may send only as members of this Entra administrative unit: the sender mailboxes.
  const units = graphCall(
    "GET",
    `/directory/administrativeUnits?$filter=${encodeURIComponent(`displayName eq '${UNIT}'`)}`,
  );
  let unitId = (units["value"] as Array<{ id: string }> | undefined)?.[0]?.id;
  if (unitId === undefined) {
    unitId = String(
      graphCall("POST", "/directory/administrativeUnits", {
        displayName: UNIT,
        description:
          "Mailboxes the Outlook Draft Agent case sender app may send as.",
      })["id"],
    );
    console.log(`created administrative unit "${UNIT}"`);
  }
  const members = new Set(
    (
      (graphCall(
        "GET",
        `/directory/administrativeUnits/${unitId}/members?$select=id`,
      )["value"] as Array<{ id: string }> | undefined) ?? []
    ).map((m) => m.id),
  );
  for (const address of senders) {
    const userId = String(
      graphCall("GET", `/users/${address}?$select=id`)["id"],
    );
    if (members.has(userId)) continue;
    graphCall("POST", `/directory/administrativeUnits/${unitId}/members/$ref`, {
      "@odata.id": `https://graph.microsoft.com/v1.0/directoryObjects/${userId}`,
    });
    console.log(`added ${address} to "${UNIT}"`);
  }

  const { appId, objectId } = ensureApp();
  if (!(await exists(token, "Get-ServicePrincipal", appId))) {
    await exo(token, "New-ServicePrincipal", {
      AppId: appId,
      ObjectId: objectId,
      DisplayName: APP,
    });
    console.log("registered the app with Exchange Online");
  }
  if (!(await exists(token, "Get-ManagementRoleAssignment", ASSIGNMENT))) {
    await exo(token, "New-ManagementRoleAssignment", {
      Name: ASSIGNMENT,
      App: objectId,
      Role: "Application Mail.Send",
      RecipientAdministrativeUnitScope: unitId,
    });
    console.log(`gave the app Mail.Send for "${UNIT}" only`);
  }
  saveLogin(appId);

  for (const resource of [senders[0] ?? "", mailbox]) {
    const [result] = await exo(token, "Test-ServicePrincipalAuthorization", {
      Identity: appId,
      Resource: resource,
    });
    console.log(
      `may send as ${resource}: ${String(result?.["InScope"] ?? "unknown")}`,
    );
  }
}

async function send(): Promise<void> {
  const login = Object.fromEntries(
    readFileSync(LOGIN_FILE, "utf8")
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [
        line.slice(0, line.indexOf("=")),
        line.slice(line.indexOf("=") + 1),
      ]),
  );
  const tokenResponse = await fetch(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: login["CASE_SENDER_CLIENT_ID"] ?? "",
        client_secret: login["CASE_SENDER_CLIENT_SECRET"] ?? "",
        scope: "https://graph.microsoft.com/.default",
      }),
    },
  );
  const token = ((await tokenResponse.json()) as { access_token?: string })
    .access_token;
  if (token === undefined)
    throw new Error("the case sender app could not sign in");
  const chosen =
    only === undefined ? cases : cases.filter((c) => c.id === only);
  if (chosen.length === 0) throw new Error(`no case has the id "${only}"`);
  for (const c of chosen) {
    const from = senderAddress(c.senderName, domain);
    const response = await fetch(
      `https://graph.microsoft.com/v1.0/users/${from}/sendMail`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          message: {
            subject: c.subject,
            body: { contentType: "Text", content: c.text },
            toRecipients: [{ emailAddress: { address: mailbox } }],
          },
          saveToSentItems: true,
        }),
      },
    );
    const detail = response.ok
      ? ""
      : ` ${(await response.text()).slice(0, 300)}`;
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        case: c.id,
        from,
        status: response.status,
      }) + detail,
    );
  }
}

await (command === "setup" ? setup() : send());

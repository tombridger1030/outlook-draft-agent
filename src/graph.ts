/**
 * The only way this agent talks to Microsoft Graph.
 *
 * It logs in as its own app (client credentials) and may make exactly six kinds of call, all on
 * the one mailbox it was given: list the Inbox, read one email, list one conversation, create a
 * reply draft, add a file to a draft, and update a message (a draft's body and category, or the
 * agent's hidden marker on an email it has handled). Anything else is refused here, before it
 * leaves the process.
 * The app is also never granted Mail.Send, so Microsoft would refuse a send even if this check
 * were wrong.
 */

const GRAPH = "https://graph.microsoft.com/v1.0";

/** Verbs the agent must never perform. Kept as a list so tests and readers can see the boundary. */
export const FORBIDDEN_VERBS = [
  "send",
  "reply",
  "replyall",
  "forward",
  "delete",
  "move",
  "copy",
] as const;

export type Method = "GET" | "POST" | "PATCH";

const ALLOWED: ReadonlyArray<{ method: Method; path: RegExp }> = [
  { method: "GET", path: /^\/users\/([^/]+)\/mailFolders\/inbox\/messages$/u },
  { method: "GET", path: /^\/users\/([^/]+)\/messages$/u },
  { method: "GET", path: /^\/users\/([^/]+)\/messages\/[A-Za-z0-9_=+-]+$/u },
  {
    method: "POST",
    path: /^\/users\/([^/]+)\/messages\/[A-Za-z0-9_=+-]+\/createReply$/u,
  },
  { method: "PATCH", path: /^\/users\/([^/]+)\/messages\/[A-Za-z0-9_=+-]+$/u },
  {
    method: "POST",
    path: /^\/users\/([^/]+)\/messages\/[A-Za-z0-9_=+-]+\/attachments$/u,
  },
];

/** Fields a PATCH may set. A draft's recipients, or any email's folder, are not among them. */
const PATCHABLE = new Set([
  "body",
  "categories",
  "singleValueExtendedProperties",
]);

/** An attachment may only be a file the agent read itself: never a link or another email. */
const FILE_ATTACHMENT = new Set([
  "@odata.type",
  "name",
  "contentType",
  "contentBytes",
]);

export class GraphRefused extends Error {}

export class GraphError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(`Graph ${status} ${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

/**
 * Throws GraphRefused unless the call is one of the allowed ones, on `mailbox`. Pure.
 *
 *   checkCall("GET", "/users/a@b.c/mailFolders/inbox/messages", undefined, "a@b.c") -> ok
 *   checkCall("POST", "/users/a@b.c/messages/AAk=/send", undefined, "a@b.c") -> throws
 */
export function checkCall(
  method: string,
  path: string,
  body: unknown,
  mailbox: string,
): void {
  const segments = path.toLowerCase().split("/");
  const verb = FORBIDDEN_VERBS.find((v) => segments.includes(v));
  if (verb !== undefined)
    throw new GraphRefused(`refused: "${verb}" is never allowed`);
  const rule = ALLOWED.find((r) => r.method === method && r.path.test(path));
  if (rule === undefined)
    throw new GraphRefused(`refused: ${method} ${path} is not an allowed call`);
  const target = decodeURIComponent(rule.path.exec(path)?.[1] ?? "");
  if (target.toLowerCase() !== mailbox.toLowerCase()) {
    throw new GraphRefused(`refused: only the configured mailbox may be used`);
  }
  if (method === "PATCH") {
    const keys =
      typeof body === "object" && body !== null ? Object.keys(body) : [];
    const extra = keys.filter((k) => !PATCHABLE.has(k));
    if (keys.length === 0 || extra.length > 0) {
      throw new GraphRefused(
        `refused: a PATCH may only set ${[...PATCHABLE].join(", ")}`,
      );
    }
  }
  if (method === "POST" && path.endsWith("/attachments")) {
    const fields =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    const keys = Object.keys(fields);
    if (
      fields["@odata.type"] !== "#microsoft.graph.fileAttachment" ||
      keys.some((k) => !FILE_ATTACHMENT.has(k))
    ) {
      throw new GraphRefused(
        "refused: an attachment may only be a file (name, contentType, contentBytes)",
      );
    }
  }
}

export type GraphCall = {
  method: Method;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /** Extra request headers, such as Prefer: outlook.body-content-type="text". */
  headers?: Record<string, string>;
};

export type Graph = {
  mailbox: string;
  call(request: GraphCall): Promise<unknown>;
};

export type GraphLogin = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailbox: string;
  fetch?: typeof fetch;
};

export function graphClient(login: GraphLogin): Graph {
  const fetchImpl = login.fetch ?? fetch;
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token !== null && Date.now() < token.expiresAt) return token.value;
    const response = await fetchImpl(
      `https://login.microsoftonline.com/${encodeURIComponent(login.tenantId)}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: login.clientId,
          client_secret: login.clientSecret,
          scope: "https://graph.microsoft.com/.default",
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const json: unknown = await response.json().catch(() => null);
    const value = readString(json, "access_token");
    const expiresIn = readNumber(json, "expires_in") ?? 3600;
    if (!response.ok || value === null) {
      throw new GraphError(
        response.status,
        readString(json, "error") ?? "token_error",
        "could not log in to Microsoft",
      );
    }
    // Renew five minutes before Microsoft says the token ends.
    token = { value, expiresAt: Date.now() + (expiresIn - 300) * 1000 };
    return value;
  }

  async function call(request: GraphCall): Promise<unknown> {
    checkCall(request.method, request.path, request.body, login.mailbox);
    const url = new URL(GRAPH + request.path);
    for (const [key, value] of Object.entries(request.query ?? {}))
      url.searchParams.set(key, value);
    const response = await fetchImpl(url, {
      method: request.method,
      headers: {
        authorization: `Bearer ${await accessToken()}`,
        ...(request.body === undefined
          ? {}
          : { "content-type": "application/json" }),
        ...request.headers,
      },
      body:
        request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(30_000),
    });
    const json: unknown =
      response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
      const error =
        typeof json === "object" && json !== null
          ? (json as { error?: unknown }).error
          : null;
      throw new GraphError(
        response.status,
        readString(error, "code") ?? "unknown",
        readString(error, "message") ?? response.statusText,
      );
    }
    return json;
  }

  return { mailbox: login.mailbox, call };
}

/** A string field of an unknown JSON value, or null. */
export function readString(value: unknown, key: string): string | null {
  if (typeof value !== "object" || value === null) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : null;
}

function readNumber(value: unknown, key: string): number | null {
  if (typeof value !== "object" || value === null) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "number" ? field : null;
}

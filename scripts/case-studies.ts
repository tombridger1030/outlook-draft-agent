import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { grade } from "../eval/grade.ts";
import type { Case } from "../eval/cases.ts";
import { graphClient, readString } from "../src/graph.ts";
import { loadLibrary } from "../src/library.ts";
import { listInbox } from "../src/mailbox.ts";
import { CATEGORIES, type Category, type Decision } from "../src/model.ts";

/**
 * Collects a live case-study run: for each case email sent to the test mailbox, finds the agent's
 * draft, grades it with the eval's checks, and writes one page with the email, the draft, its
 * attachments and the time it took. Reads mail only (through the agent's guarded Graph client).
 *
 *   node --env-file=$HOME/.config/outlook-draft-agent/env.local scripts/case-studies.ts \
 *     --since 2026-12-10T08:00:00Z --notes firm-notes.md --sign-off "Firm Ltd." \
 *     --out ../proof/run --cases my-cases.json --cases other-cases.json [--serve 8787]
 *
 * --until <time> leaves out email received at or after that time, so an earlier run can be graded
 * again after a later one (with DRAFT_CATEGORY set to the category its drafts were renamed to).
 *
 * A case file is a JSON list of { id, subject, senderName, building, text, expect: { decision,
 * categories, attach, attachAlso, mustInclude, mustNot, note } }; the patterns are regular
 * expressions as strings, matched case-insensitively, and building is the building the email is
 * about (or null). Screenshots named <case id>.png in <out>/screenshots are shown when present.
 * scripts/case-senders.ts sends the emails, each from its sender's own mailbox.
 */

type LiveCase = {
  id: string;
  subject: string;
  senderName: string;
  building?: string | null;
  text: string;
  expect: {
    decision: "draft" | "skip";
    categories?: string[];
    attach?: string[];
    attachAlso?: string[];
    mustInclude?: string[];
    mustNot?: string[];
    note?: string;
  };
};

const args = process.argv.slice(2);
const option = (name: string): string[] =>
  args.flatMap((a, i) =>
    a === `--${name}` && args[i + 1] !== undefined
      ? [args[i + 1] as string]
      : [],
  );
const since = option("since")[0];
const until = option("until")[0];
const notesFile = option("notes")[0];
const signOff = option("sign-off")[0];
const out = option("out")[0];
if (
  since === undefined ||
  notesFile === undefined ||
  signOff === undefined ||
  out === undefined
) {
  console.error("Usage: see the comment at the top of scripts/case-studies.ts");
  process.exit(1);
}
const sources = option("cases").map((file) => ({
  file,
  cases: JSON.parse(readFileSync(file, "utf8")) as LiveCase[],
}));
const voice = readFileSync(notesFile, "utf8");
const library = loadLibrary(
  new URL("../library-sample", import.meta.url).pathname,
);
const DRAFT_CATEGORY = process.env.DRAFT_CATEGORY?.trim() || "AI draft";
const OWNER_CHECK =
  process.env.OWNER_CHECK_CATEGORY?.trim() || "AI draft: check owner";
const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "")
    throw new Error(`${name} is not set`);
  return value;
};
const graph = graphClient({
  tenantId: env("MS_TENANT_ID"),
  clientId: env("MS_CLIENT_ID"),
  clientSecret: env("MS_CLIENT_SECRET"),
  mailbox: env("MAILBOX"),
});

const inbox = (await listInbox(graph, new Date(since), 100)).filter(
  (e) => until === undefined || new Date(e.receivedAt) < new Date(until),
);

type Row = {
  source: string;
  case: LiveCase;
  receivedAt: string | null;
  draftedAt: string | null;
  seconds: number | null;
  marker: string | null;
  from: string | null;
  reply: string | null;
  attachments: string[];
  categories: string[];
  webLink: string | null;
  failures: string[];
};

const rows: Row[] = [];
for (const { file, cases } of sources) {
  for (const c of cases) {
    const email = inbox.find((e) => e.subject.trim() === c.subject.trim());
    const row: Row = {
      source: file.split("/").pop() ?? file,
      case: c,
      receivedAt: email?.receivedAt ?? null,
      draftedAt: null,
      seconds: null,
      marker: email?.handled ?? null,
      from:
        email?.from === null || email?.from === undefined
          ? null
          : `${email.from.name} <${email.from.address}>`,
      reply: null,
      attachments: [],
      categories: [],
      webLink: null,
      failures: [],
    };
    if (email === undefined) {
      row.failures.push("email not found in the Inbox");
      rows.push(row);
      continue;
    }
    const thread = await graph.call({
      method: "GET",
      path: `/users/${graph.mailbox}/messages`,
      query: {
        $filter: `conversationId eq '${email.conversationId.replaceAll("'", "''")}'`,
        $select: "id,isDraft,categories,createdDateTime,webLink,uniqueBody",
        $expand: "attachments($select=name,size)",
      },
      headers: { Prefer: 'outlook.body-content-type="text"' },
    });
    const items = Array.isArray((thread as { value?: unknown }).value)
      ? ((thread as { value: unknown[] }).value as Array<
          Record<string, unknown>
        >)
      : [];
    // The agent's draft for this email: the first one made after it arrived, so a draft left
    // from an earlier run with the same subject is never picked up.
    const draft = items
      .filter(
        (m) =>
          m.isDraft === true &&
          Array.isArray(m.categories) &&
          m.categories.includes(DRAFT_CATEGORY) &&
          (readString(m, "createdDateTime") ?? "") >= email.receivedAt,
      )
      .sort((a, b) =>
        String(a.createdDateTime).localeCompare(String(b.createdDateTime)),
      )[0];
    let decision: Decision | null = null;
    if (draft !== undefined) {
      row.draftedAt = readString(draft, "createdDateTime");
      row.webLink = readString(draft, "webLink");
      // uniqueBody leaves out the quoted original for outside senders but not always for senders
      // in the same tenant, so the text stops at Outlook's divider line above the quote.
      row.reply = (readString(draft.uniqueBody, "content") ?? "")
        .replaceAll("\r\n", "\n")
        .replace(/_{10,}[\s\S]*$/u, "")
        .trim();
      row.attachments = (
        Array.isArray(draft.attachments) ? draft.attachments : []
      ).flatMap((a) => readString(a, "name") ?? []);
      row.categories = (draft.categories as unknown[]).filter(
        (v): v is string => typeof v === "string",
      );
      const category = (row.marker ?? "").replace(/^drafted:/u, "");
      decision = {
        kind: "draft",
        category: CATEGORIES.includes(category as Category)
          ? (category as Category)
          : "other",
        reason: "",
        // Outlook's text view puts a blank line between paragraphs as the HTML shows them.
        reply: row.reply.replaceAll(/\n{3,}/gu, "\n\n"),
        attachments: library
          .filter((d) => row.attachments.includes(d.name))
          .map((d) => d.id),
      };
    } else if ((row.marker ?? "").startsWith("skipped")) {
      decision = { kind: "skip", category: "other", reason: row.marker ?? "" };
    }
    if (row.draftedAt !== null)
      row.seconds =
        (Date.parse(row.draftedAt) - Date.parse(email.receivedAt)) / 1000;
    if (decision === null) {
      row.failures.push(
        row.marker === null ? "not handled yet" : `no draft (${row.marker})`,
      );
    } else {
      const asCase: Case = {
        id: c.id,
        from: { name: c.senderName, address: email.from?.address ?? "" },
        subject: c.subject,
        text: c.text,
        ...(c.building ? { building: c.building } : {}),
        expect:
          c.expect.decision === "skip"
            ? { decision: "skip" }
            : {
                decision: "draft",
                categories: (c.expect.categories ?? []) as Category[],
                must: (c.expect.mustInclude ?? []).map(
                  (p) => new RegExp(p, "iu"),
                ),
                mustNot: (c.expect.mustNot ?? []).map(
                  (p) => new RegExp(p, "iu"),
                ),
                attach: c.expect.attach ?? [],
                attachAlso: c.expect.attachAlso ?? [],
              },
      };
      // Emails sent from one shared account (the first live run) may be greeted by its name.
      const fromName = email.from?.name ?? "";
      row.failures = grade(asCase, decision, {
        voice,
        signOff,
        library,
        alsoGreets:
          fromName === "" || fromName === c.senderName
            ? []
            : [fromName.split(" ")[0] ?? ""],
      });
      if (decision.kind === "draft") {
        const ownerDocument = library.some(
          (d) => d.checkOwner && decision.attachments.includes(d.id),
        );
        const marked = row.categories.includes(OWNER_CHECK);
        if (ownerDocument && !marked)
          row.failures.push(`owner-only document without "${OWNER_CHECK}"`);
        if (!ownerDocument && marked)
          row.failures.push(`"${OWNER_CHECK}" with no owner-only document`);
      }
    }
    rows.push(row);
  }
}

mkdirSync(join(out, "documents"), { recursive: true });
for (const d of library) copyFileSync(d.path, join(out, "documents", d.name));
writeFileSync(join(out, "run.json"), JSON.stringify(rows, null, 2));

const esc = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const passed = rows.filter((r) => r.failures.length === 0).length;
const times = rows
  .flatMap((r) => (r.seconds === null ? [] : [r.seconds]))
  .sort((a, b) => a - b);
// With an even count, the median is the mean of the two middle times.
const middle = Math.floor(times.length / 2);
const median =
  times.length === 0
    ? null
    : times.length % 2 === 1
      ? (times[middle] ?? null)
      : ((times[middle - 1] ?? 0) + (times[middle] ?? 0)) / 2;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Outlook Draft Agent: live case studies</title>
<style>
body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;background:#f4f4f2;color:#1d1d1b}
header{padding:28px 40px 12px}h1{font-size:24px;margin:0 0 4px}header p{margin:4px 0;color:#555}
.case{background:#fff;margin:18px 40px;border-radius:10px;padding:20px 24px;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.top{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}.top h2{font-size:18px;margin:0}
.pill{font-size:12px;padding:2px 9px;border-radius:99px;background:#eee}.cat{background:#e3ecfb;color:#1d3f7a}.pass{background:#dff3e4;color:#14612b}.fail{background:#fbe3e1;color:#9b1c13}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:12px}
.box{white-space:pre-wrap;background:#fafaf8;border:1px solid #e6e6e1;border-radius:8px;padding:12px 14px;font-size:14px}
h3{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#777;margin:0 0 6px}
.note{color:#555;font-size:14px;margin-top:10px}.fails{color:#9b1c13;font-size:14px}
img{max-width:100%;border:1px solid #ddd;border-radius:8px;margin-top:12px}a{color:#0b57d0}
</style></head><body>
<header><h1>Outlook Draft Agent: live case studies</h1>
<p>Each email below was sent to the test mailbox as real email and drafted by the deployed agent, with no human step. Graded by code against what each case's author said a good reply does.</p>
<p><b>${passed} of ${rows.length} passed.</b> Median time from arrival to draft: ${median === null ? "n/a" : `${median.toFixed(1)} s`}.</p></header>
${rows
  .map(
    (r) => `<section class="case" id="${esc(r.case.id)}">
<div class="top"><h2>${esc(r.case.subject)}</h2>
<span class="pill ${r.failures.length === 0 ? "pass" : "fail"}">${r.failures.length === 0 ? "pass" : "fail"}</span>
<span class="pill">${esc(r.case.id)}</span><span class="pill">written by: ${esc(r.source)}</span>
${r.seconds === null ? "" : `<span class="pill">drafted ${r.seconds.toFixed(0)} s after arrival</span>`}
${r.marker === null ? "" : `<span class="pill">${esc(r.marker)}</span>`}
${r.categories.map((k) => `<span class="pill cat">${esc(k)}</span>`).join("")}</div>
${r.failures.length === 0 ? "" : `<p class="fails">Failed: ${esc(r.failures.join("; "))}</p>`}
<div class="cols"><div><h3>The email</h3><div class="box">${r.from === null ? "" : `<b>From:</b> ${esc(r.from)}\n\n`}${esc(r.case.text)}</div></div>
<div><h3>The agent's draft</h3><div class="box">${r.reply === null ? "<i>No draft.</i>" : esc(r.reply)}</div>
${r.attachments.length === 0 ? "" : `<p>Attached: ${r.attachments.map((n) => `<a href="documents/${encodeURIComponent(n)}">${esc(n)}</a>`).join(", ")}</p>`}</div></div>
<p class="note"><b>A good reply:</b> ${esc(r.case.expect.note ?? "")}</p>
${existsSync(join(out, "screenshots", `${r.case.id}.png`)) ? `<img src="screenshots/${encodeURIComponent(r.case.id)}.png" alt="The draft in Outlook">` : ""}
</section>`,
  )
  .join("\n")}
</body></html>`;
writeFileSync(join(out, "index.html"), html);
console.log(
  JSON.stringify({
    passed,
    total: rows.length,
    medianSeconds: median,
    page: join(out, "index.html"),
  }),
);

const port = option("serve")[0];
if (port !== undefined) {
  const types: Record<string, string> = {
    ".html": "text/html",
    ".png": "image/png",
    ".pdf": "application/pdf",
    ".json": "application/json",
  };
  createServer((request, response) => {
    const path = decodeURIComponent(
      new URL(request.url ?? "/", "http://localhost").pathname,
    );
    const file = join(out, path === "/" ? "index.html" : path);
    if (!file.startsWith(join(out)) || !existsSync(file)) {
      response.writeHead(404).end("not found");
      return;
    }
    response.writeHead(200, {
      "content-type": types[extname(file)] ?? "application/octet-stream",
    });
    response.end(readFileSync(file));
  }).listen(Number(port), "127.0.0.1", () =>
    console.log(`http://127.0.0.1:${port}/`),
  );
}

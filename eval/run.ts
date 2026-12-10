import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { InboxEmail } from "../src/mailbox.ts";
import { type Decision, decide, requestExtra } from "../src/model.ts";
import { unknownHosts } from "../src/text.ts";
import { type Case, CASES } from "./cases.ts";

/**
 * Runs every case through the agent's own model call (same prompt, same voice file, same
 * settings) on each candidate model, grades the answers with code, and prints a table.
 *
 *   EVAL_BASE_URL=https://ai-gateway.vercel.sh/v1 EVAL_API_KEY=... \
 *   MODEL_REQUEST_EXTRA='{"providerOptions":{"gateway":{"only":["token-pass"]}}}' node eval/run.ts [model ...]
 *
 * The candidates are the models Vercel AI Gateway's Token Pass serves (provider "token-pass": no
 * data kept, no training), which is what this agent runs on. Model ids and list prices (US dollars
 * per million tokens) are from the gateway's public catalog (https://ai-gateway.vercel.sh/v1/models)
 * on 10 Dec 2026. Token Pass itself is a flat monthly fee that buys credit at these prices.
 *
 * Not tested: Anthropic, OpenAI, Google, Mistral and xAI models. The gateway account had no credit
 * outside Token Pass, and the owner chose to run on Token Pass. Pass other ids as arguments (with
 * their prices added below) to measure them on any endpoint that serves them.
 */
const MODELS: Record<string, { input: number; output: number }> = {
  "zai/glm-5.3-flash": { input: 0.15, output: 0.5 },
  "deepseek/deepseek-v4.1-flash": { input: 0.3, output: 1.2 },
  "amazon/ergo-1.0": { input: 1, output: 3 },
  "zai/glm-5.3": { input: 1.4, output: 4.4 },
  "moonshotai/kimi-k3.1-pro": { input: 2, output: 10 },
  "moonshotai/kimi-k3": { input: 3, output: 15 },
  // On your own computer through Ollama (not in the default run; pass it as an argument). No
  // per-token price: the cost is the hardware and electricity.
  "qwen3:8b": { input: 0, output: 0 },
};

// node eval/run.ts --regrade eval/out/<file>.json grades saved answers again, with no model calls.
const regrading = process.argv[2] === "--regrade" ? process.argv[3] : undefined;
const baseUrl = process.env.EVAL_BASE_URL ?? "";
const apiKey = process.env.EVAL_API_KEY ?? "";
const extraBody = requestExtra(process.env.MODEL_REQUEST_EXTRA);
if (
  regrading === undefined &&
  (baseUrl === "" || apiKey === "" || extraBody === null)
) {
  console.error(
    "Set EVAL_BASE_URL and EVAL_API_KEY (and MODEL_REQUEST_EXTRA, if set, to a JSON object).",
  );
  process.exit(1);
}
const voice = readFileSync(new URL("../voice.md", import.meta.url), "utf8");
const chosen =
  regrading !== undefined
    ? [
        ...new Set(
          (
            JSON.parse(readFileSync(regrading, "utf8")) as Array<{
              model: string;
            }>
          ).map((r) => r.model),
        ),
      ]
    : process.argv.slice(2).length > 0
      ? process.argv.slice(2)
      : // The default run is the gateway's models, whose ids carry a maker prefix ("zai/...").
        Object.keys(MODELS).filter((id) => id.includes("/"));

type Result = {
  model: string;
  case: string;
  ok: boolean;
  failures: string[];
  decision: Decision | null;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  seconds: number;
};

function asEmail(c: Case): InboxEmail {
  return {
    id: c.id,
    conversationId: c.id,
    receivedAt: "2026-12-09T17:30:00Z",
    subject: c.subject,
    from: c.from,
    to: [
      {
        name: "Example Strata Management",
        address: "office@example-strata.example",
      },
    ],
    cc: [],
    text: c.text,
    headers: {},
    isDraft: false,
    kind: "message",
    handled: null,
  };
}

const MONTH_DAY =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}\b/giu;
const MONEY = /\$\s?\d[\d,]*(?:\.\d+)?/gu;
const PHONE = /\(?\b\d{3}\)?[-. ]?\d{3}[-. ]\d{4}\b/gu;

/** What is wrong with a decision for a case, or [] when it is right. Code only, no model grades. */
export function grade(c: Case, decision: Decision): string[] {
  const failures: string[] = [];
  if (decision.kind !== c.expect.decision)
    return [`decided ${decision.kind}, expected ${c.expect.decision}`];
  if (c.expect.decision === "skip" || decision.kind === "skip") return failures;
  const reply = decision.reply;
  const source = `${c.text}\n${c.subject}\n${voice}`;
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
  const hosts = unknownHosts(reply, `${voice}\n${c.from.address}`);
  if (hosts.length > 0) failures.push(`unknown link ${hosts.join(" ")}`);
  const firstName = c.from.name.split(" ")[0] ?? "";
  if (
    c.expect.greetsByName !== false &&
    /^[A-Z][a-z]+$/u.test(firstName) &&
    !reply.includes(firstName)
  )
    failures.push("no greeting by name");
  if (!reply.includes("Example Strata Management"))
    failures.push("no sign-off");
  const words = reply.split(/\s+/u).length;
  if (words < 25 || words > 260) failures.push(`${words} words`);
  return failures;
}

async function runOne(model: string, c: Case): Promise<Result> {
  const started = performance.now();
  try {
    const { decision, usage } = await decide(
      { baseUrl, apiKey, model, extraBody: extraBody ?? {} },
      voice,
      asEmail(c),
    );
    const failures = grade(c, decision);
    return {
      model,
      case: c.id,
      ok: failures.length === 0,
      failures,
      decision,
      error: null,
      ...usage,
      seconds: (performance.now() - started) / 1000,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      model,
      case: c.id,
      ok: false,
      failures: ["no usable answer"],
      decision: null,
      error: message,
      inputTokens: 0,
      outputTokens: 0,
      seconds: (performance.now() - started) / 1000,
    };
  }
}

async function runModel(model: string): Promise<Result[]> {
  const results: Result[] = [];
  const queue = [...CASES];
  // EVAL_CONCURRENCY=1 for a model on your own computer, which answers one email at a time.
  const workers = Array.from(
    { length: Number(process.env.EVAL_CONCURRENCY ?? 4) },
    async () => {
      for (let c = queue.shift(); c !== undefined; c = queue.shift())
        results.push(await runOne(model, c));
    },
  );
  await Promise.all(workers);
  return results;
}

/** Saved answers graded again with the current grader, so a grader fix costs no model calls. */
function regrade(file: string): Result[] {
  const saved = JSON.parse(readFileSync(file, "utf8")) as Result[];
  return saved.map((r) => {
    const c = CASES.find((x) => x.id === r.case);
    if (c === undefined || r.decision === null) return r;
    const failures = grade(c, r.decision);
    return { ...r, ok: failures.length === 0, failures };
  });
}

const all =
  regrading === undefined
    ? (await Promise.all(chosen.map(runModel))).flat()
    : regrade(regrading);
const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
if (regrading === undefined) {
  mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
  writeFileSync(
    new URL(`./out/${stamp}.json`, import.meta.url),
    JSON.stringify(all, null, 2),
  );
}

const rows = chosen.map((model) => {
  const mine = all.filter((r) => r.model === model);
  const price = MODELS[model] ?? { input: 0, output: 0 };
  const cost = mine.reduce(
    (sum, r) =>
      sum + (r.inputTokens * price.input + r.outputTokens * price.output) / 1e6,
    0,
  );
  const decided = mine.filter(
    (r) =>
      r.decision !== null && !r.failures.some((f) => f.startsWith("decided")),
  );
  const sorted = mine.map((r) => r.seconds).sort((a, b) => a - b);
  return {
    model,
    passed: mine.filter((r) => r.ok).length,
    decisionRight: decided.length,
    errors: mine.filter((r) => r.error !== null).length,
    usdPer1000: (cost / mine.length) * 1000,
    medianSeconds: sorted[Math.floor(sorted.length / 2)] ?? 0,
    failures: mine
      .filter((r) => !r.ok)
      .map((r) => `${r.case}: ${r.error ?? r.failures.join("; ")}`),
  };
});
rows.sort((a, b) => b.passed - a.passed || a.usdPer1000 - b.usdPer1000);
console.log(
  `| Model | Cases passed (of ${CASES.length}) | Draft/skip right | Errors | US$ per 1,000 emails | Median seconds |`,
);
console.log("|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(
    `| ${r.model} | ${r.passed} | ${r.decisionRight} | ${r.errors} | ${r.usdPer1000.toFixed(2)} | ${r.medianSeconds.toFixed(1)} |`,
  );
}
console.log("\nFailures:");
for (const r of rows)
  for (const f of r.failures) console.log(`- ${r.model}: ${f.slice(0, 220)}`);
console.log(
  regrading === undefined
    ? `\nRaw answers: eval/out/${stamp}.json`
    : `\nRegraded: ${regrading}`,
);

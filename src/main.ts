import { readFileSync } from "node:fs";
import { createAgent, type Log } from "./agent.ts";
import { graphClient } from "./graph.ts";
import { decide, requestExtra } from "./model.ts";

/**
 * Starts the agent: checks the mailbox every POLL_SECONDS and drafts replies until stopped.
 * With --once it checks one time and exits. Settings come from the environment (env.example).
 */

const log: Log = (event, fields = {}) => {
  process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`,
  );
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (value === undefined || value === "") {
    log("config_missing", { name });
    process.exit(1);
  }
  return value;
}

function number(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    log("config_invalid", { name });
    process.exit(1);
  }
  return value;
}

const mailbox = required("MAILBOX");
const voiceFile =
  process.env.VOICE_FILE?.trim() ||
  new URL("../voice.md", import.meta.url).pathname;
const voice = readFileSync(voiceFile, "utf8");
const graph = graphClient({
  tenantId: required("MS_TENANT_ID"),
  clientId: required("MS_CLIENT_ID"),
  clientSecret: required("MS_CLIENT_SECRET"),
  mailbox,
});
const extraBody = requestExtra(process.env.MODEL_REQUEST_EXTRA);
if (extraBody === null) {
  log("config_invalid", { name: "MODEL_REQUEST_EXTRA" });
  process.exit(1);
}
const model = {
  baseUrl: required("MODEL_BASE_URL"),
  apiKey: required("MODEL_API_KEY"),
  model: required("MODEL_NAME"),
  extraBody,
};
const pollSeconds = number("POLL_SECONDS", 60);
const dryRun = process.env.DRY_RUN?.trim().toLowerCase() === "true";

const agent = createAgent(
  graph,
  (email) => decide(model, voice, email),
  {
    lookbackHours: number("LOOKBACK_HOURS", 24),
    category: process.env.DRAFT_CATEGORY?.trim() || "AI draft",
    voice,
    dryRun,
  },
  log,
);

/** One check of the mailbox. False when the check itself failed (an email failing is logged). */
async function poll(): Promise<boolean> {
  try {
    const result = await agent.runOnce();
    if (result.drafted + result.skipped + result.failed > 0)
      log("poll", result);
    return true;
  } catch (error) {
    log("poll_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

log("started", { mailbox, model: model.model, pollSeconds, dryRun });
if (process.argv.includes("--once")) {
  process.exitCode = (await poll()) ? 0 : 1;
} else {
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      stopping = true;
      log("stopping", { signal });
    });
  }
  while (!stopping) {
    await poll();
    const wake = Date.now() + pollSeconds * 1000;
    while (!stopping && Date.now() < wake)
      await new Promise((r) => setTimeout(r, 1000));
  }
}

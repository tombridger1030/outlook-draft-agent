import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("..", import.meta.url).pathname;
const skip = new Set([".git", "node_modules", "package-lock.json"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (skip.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test("no file in the repo contains an em dash", () => {
  const found = files(root).filter((path) =>
    readFileSync(path, "utf8").includes("\u2014"),
  );
  assert.deepEqual(found, []);
});

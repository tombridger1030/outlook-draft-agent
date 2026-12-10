import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { attachmentOf, LibraryError, loadLibrary } from "../src/library.ts";

function library(index: unknown, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "oda-library-"));
  writeFileSync(join(dir, "index.json"), JSON.stringify(index));
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(dir, name), text);
  return dir;
}

const entry = {
  id: "bylaws",
  file: "bylaws.pdf",
  title: "Bylaws",
  about: "Fine for anyone.",
};

test("loadLibrary reads the index and attachmentOf reads the file", () => {
  const dir = library([entry], { "bylaws.pdf": "%PDF-1.4" });
  const [doc] = loadLibrary(dir);
  assert.ok(doc);
  assert.equal(doc.contentType, "application/pdf");
  assert.deepEqual(attachmentOf(doc), {
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: "bylaws.pdf",
    contentType: "application/pdf",
    contentBytes: Buffer.from("%PDF-1.4").toString("base64"),
  });
});

test("loadLibrary refuses an index it cannot trust", () => {
  const bad: unknown[] = [
    { not: "a list" },
    [{ ...entry, file: "../secret.pdf" }],
    [{ ...entry, file: "missing.pdf" }],
    [{ ...entry, id: "Bylaws 2026" }],
    [entry, entry],
    [{ ...entry, file: "run.sh" }],
    [{ ...entry, about: "" }],
  ];
  for (const index of bad) {
    assert.throws(
      () => loadLibrary(library(index, { "bylaws.pdf": "x", "run.sh": "x" })),
      LibraryError,
    );
  }
  assert.throws(() => loadLibrary("/nonexistent/folder"), LibraryError);
});

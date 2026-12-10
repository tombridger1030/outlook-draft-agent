import { readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

/**
 * The firm's document library: a folder with the documents and an index.json describing them.
 * The model sees only the index (id, title, about); the agent reads a file only to attach it.
 *
 *   [{ "id": "bylaws", "file": "bylaws.pdf", "title": "Bylaws, Example Tower",
 *      "about": "The full bylaws. Fine for any owner or tenant." },
 *    { "id": "statement-305", "file": "statement-305.pdf", "title": "Account statement, unit 305",
 *      "about": "Only for the owner of unit 305.", "checkOwner": true }]
 */
export type LibraryEntry = {
  id: string;
  title: string;
  about: string;
  /** Absolute path of the document. */
  path: string;
  name: string;
  contentType: string;
  /**
   * True for a document about one owner's unit, such as an account statement or a Form B. A
   * draft that attaches one is marked for the reviewer to check the sender owns the unit, since
   * the agent attaches it on the strength of what the email says.
   */
  checkOwner: boolean;
};

/** Graph takes a file attachment in one request up to 3 MB. */
const MAX_BYTES = 3 * 1024 * 1024;

const TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};

export class LibraryError extends Error {}

/** Reads and checks a library folder's index.json. Throws LibraryError with what is wrong. */
export function loadLibrary(dir: string): LibraryEntry[] {
  let index: unknown;
  try {
    index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  } catch (error) {
    throw new LibraryError(
      `cannot read ${join(dir, "index.json")}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!Array.isArray(index))
    throw new LibraryError("index.json must be a list");
  const seen = new Set<string>();
  return index.map((item: unknown, n) => {
    const field = (key: string): string => {
      const value = (item as Record<string, unknown> | null)?.[key];
      if (typeof value !== "string" || value.trim() === "")
        throw new LibraryError(`index.json entry ${n + 1} has no "${key}"`);
      return value.trim();
    };
    const id = field("id");
    const file = field("file");
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(id))
      throw new LibraryError(
        `id "${id}" may use only lower-case letters, digits and hyphens`,
      );
    if (seen.has(id)) throw new LibraryError(`id "${id}" appears twice`);
    seen.add(id);
    // A plain file name in this folder: never a path that could reach outside it.
    if (file.includes("/") || file.includes("\\") || file.startsWith("."))
      throw new LibraryError(
        `file "${file}" must be a file name in the folder`,
      );
    const contentType = TYPES[extname(file).toLowerCase()];
    if (contentType === undefined)
      throw new LibraryError(`file "${file}" is not a type the agent attaches`);
    const path = join(dir, file);
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      throw new LibraryError(`file "${file}" is missing`);
    }
    if (size > MAX_BYTES) throw new LibraryError(`file "${file}" is over 3 MB`);
    const checkOwner = (item as Record<string, unknown>)["checkOwner"];
    if (checkOwner !== undefined && typeof checkOwner !== "boolean")
      throw new LibraryError(
        `id "${id}" has a "checkOwner" that is not true or false`,
      );
    return {
      id,
      title: field("title"),
      about: field("about"),
      path,
      name: file,
      contentType,
      checkOwner: checkOwner === true,
    };
  });
}

/** The document as a Graph file attachment body. */
export function attachmentOf(entry: LibraryEntry): {
  "@odata.type": "#microsoft.graph.fileAttachment";
  name: string;
  contentType: string;
  contentBytes: string;
} {
  return {
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: entry.name,
    contentType: entry.contentType,
    contentBytes: readFileSync(entry.path).toString("base64"),
  };
}

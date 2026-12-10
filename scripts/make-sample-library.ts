// Generates the PDFs in library-sample/ from the plain-text files in
// library-sample/source/, in the order listed in library-sample/index.json.
//
//   node scripts/make-sample-library.ts
//
// Zero dependencies: the PDF bytes are written by hand (catalog, pages, the two
// standard Helvetica fonts, one content stream per page, an ExtGState for the
// watermark, and an xref table with real byte offsets). The output has no
// timestamps, so running it twice gives identical bytes.
//
// Source markup (one document per .txt file):
//   first line      the document title (bold, large)
//   # text          section heading (bold)
//   ## text         sub-heading (bold, body size)
//   blank line      ends a paragraph; consecutive lines are joined into one
//   - text          bullet; "  - text" is a nested bullet; continuation lines
//                   of a bullet start with spaces
//   > text          indented paragraph; ">> text" indents further
//   | a | b | c    table row of 2 to 5 cells separated by " | ", with a rule
//                   underneath; "|| a | b" is the same row in bold. A cell that
//                   is only a money amount is right-aligned in rows of 3 or
//                   more cells.
// Curly quotes, en dashes and bullets are mapped to plain WinAnsi characters.
// Anything outside printable ASCII after that mapping is an error, so a stray
// character never turns into a wrong glyph.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Page geometry and type sizes (points)

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 72;
const TEXT_W = PAGE_W - 2 * MARGIN;
const TOP = PAGE_H - MARGIN;
const BOTTOM = MARGIN;

const BODY = 10;
const BODY_LEADING = 13;
const TITLE = 16;
const TITLE_LEADING = 20;
const H1 = 12;
const H1_LEADING = 15;
const PARA_GAP = 5;
const INDENT = 18;
const BULLET_INDENT = 14;
const BULLET_TEXT = 12;
const CELL_PAD = 4;
// Column widths (fractions of the text width) for rows of 2, 3, 4 and 5 cells.
const COLUMN_WIDTHS: number[][] = [
  [0.56, 0.44],
  [0.46, 0.27, 0.27],
  [0.2, 0.4, 0.2, 0.2],
  [0.17, 0.35, 0.16, 0.16, 0.16],
];
const MONEY = /^-?\$[\d,]+(\.\d\d)?$/;

const HEADER_TEXT =
  "SAMPLE: invented document for testing. Not a real strata corporation.";

// ---------------------------------------------------------------------------
// Helvetica and Helvetica-Bold advance widths (Adobe AFM, per 1000 em) for the
// WinAnsi codes 32 to 126. In WinAnsi, code 39 is quotesingle and 96 is grave.

type FontName = "F1" | "F2";

const WIDTHS_REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];

const WIDTHS_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584,
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
  556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
  500, 389, 280, 389, 584,
];

function charWidth(font: FontName, ch: string): number {
  const table = font === "F2" ? WIDTHS_BOLD : WIDTHS_REGULAR;
  const w = table[ch.charCodeAt(0) - 32];
  if (w === undefined)
    throw new Error(`No width for character code ${ch.charCodeAt(0)}`);
  return w;
}

function textWidth(font: FontName, size: number, text: string): number {
  let total = 0;
  for (const ch of text) total += charWidth(font, ch);
  return (total * size) / 1000;
}

// ---------------------------------------------------------------------------
// Text cleanup

function clean(text: string, where: string): string {
  const mapped = text
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–−]/g, "-")
    .replace(/…/g, "...")
    .replace(/[   ]/g, " ")
    .replace(/•/g, "-")
    .replace(/\t/g, " ");
  for (const ch of mapped) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code > 126) {
      throw new Error(
        `${where}: unsupported character U+${code.toString(16).toUpperCase().padStart(4, "0")}`,
      );
    }
  }
  return mapped;
}

function wrap(
  text: string,
  font: FontName,
  size: number,
  width: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ").filter((w) => w !== "")) {
    let rest = word;
    // Break a word that is wider than a whole line (long runs of dots, say).
    while (textWidth(font, size, rest) > width) {
      let cut = 1;
      while (
        cut < rest.length &&
        textWidth(font, size, rest.slice(0, cut + 1)) <= width
      )
        cut++;
      if (line !== "") {
        lines.push(line);
        line = "";
      }
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    const candidate = line === "" ? rest : `${line} ${rest}`;
    if (line !== "" && textWidth(font, size, candidate) > width) {
      lines.push(line);
      line = rest;
    } else {
      line = candidate;
    }
  }
  if (line !== "") lines.push(line);
  return lines.length > 0 ? lines : [""];
}

// ---------------------------------------------------------------------------
// Parse the source markup into blocks

type Block =
  | { kind: "title"; text: string }
  | { kind: "heading"; level: 1 | 2; text: string }
  | { kind: "para"; indent: number; text: string }
  | { kind: "bullet"; level: number; text: string }
  | { kind: "row"; bold: boolean; cells: string[] };

function parse(source: string, where: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let open: Block | undefined;
  let titled = false;

  const flush = () => {
    if (open) blocks.push(open);
    open = undefined;
  };

  lines.forEach((raw, i) => {
    const here = `${where}:${i + 1}`;
    const line = clean(raw.replace(/\s+$/, ""), here);
    if (line.trim() === "") return flush();
    if (!titled) {
      titled = true;
      blocks.push({ kind: "title", text: line.trim() });
      return;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^(\|\|?) (.*)$/))) {
      flush();
      const cells = (m[2] ?? "").split(" | ").map((cell) => cell.trim());
      if (cells.length > COLUMN_WIDTHS.length + 1 || cells.length < 2) {
        throw new Error(
          `${here}: a table row needs 2 to ${COLUMN_WIDTHS.length + 1} cells`,
        );
      }
      blocks.push({ kind: "row", bold: m[1] === "||", cells });
    } else if ((m = line.match(/^## (.*)$/))) {
      flush();
      blocks.push({ kind: "heading", level: 2, text: (m[1] ?? "").trim() });
    } else if ((m = line.match(/^# (.*)$/))) {
      flush();
      blocks.push({ kind: "heading", level: 1, text: (m[1] ?? "").trim() });
    } else if ((m = line.match(/^( *)- (.*)$/))) {
      flush();
      open = {
        kind: "bullet",
        level: Math.floor((m[1] ?? "").length / 2),
        text: (m[2] ?? "").trim(),
      };
    } else if ((m = line.match(/^(>{1,3}) (.*)$/))) {
      flush();
      open = {
        kind: "para",
        indent: (m[1] ?? ">").length,
        text: (m[2] ?? "").trim(),
      };
    } else if (open && (open.kind === "para" || open.kind === "bullet")) {
      open.text += ` ${line.trim()}`;
    } else {
      open = { kind: "para", indent: 0, text: line.trim() };
    }
  });
  flush();
  if (!titled) throw new Error(`${where}: empty source`);
  return blocks;
}

// ---------------------------------------------------------------------------
// Layout: turn blocks into drawing operations, page by page

function num(n: number): string {
  return Number.isInteger(n)
    ? String(n)
    : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function escapeText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function drawText(
  font: FontName,
  size: number,
  x: number,
  y: number,
  text: string,
): string {
  return `BT /${font} ${num(size)} Tf ${num(x)} ${num(y)} Td (${escapeText(text)}) Tj ET`;
}

function drawRule(
  x1: number,
  x2: number,
  y: number,
  grey: number,
  widthPt: number,
): string {
  return `q ${num(grey)} G ${num(widthPt)} w ${num(x1)} ${num(y)} m ${num(x2)} ${num(y)} l S Q`;
}

function layout(blocks: Block[]): string[][] {
  const pages: string[][] = [[]];
  let y = TOP;

  const ops = () => pages[pages.length - 1] as string[];
  const newPage = () => {
    pages.push([]);
    y = TOP;
  };
  const atTop = () => y === TOP;
  const need = (height: number) => {
    if (y - height < BOTTOM && !atTop()) newPage();
  };

  let afterRow = false;
  for (const block of blocks) {
    // Leave a little air between a table and whatever follows it.
    if (afterRow && block.kind !== "row") y -= PARA_GAP + 3;
    afterRow = block.kind === "row";
    switch (block.kind) {
      case "title": {
        const lines = wrap(block.text, "F2", TITLE, TEXT_W);
        need(lines.length * TITLE_LEADING + 2 * BODY_LEADING);
        for (const line of lines) {
          ops().push(drawText("F2", TITLE, MARGIN, y - TITLE, line));
          y -= TITLE_LEADING;
        }
        y -= PARA_GAP;
        ops().push(drawRule(MARGIN, MARGIN + TEXT_W, y + 1, 0.6, 0.6));
        y -= 8;
        break;
      }
      case "heading": {
        const size = block.level === 1 ? H1 : BODY;
        const leading = block.level === 1 ? H1_LEADING : BODY_LEADING;
        const before = atTop() ? 0 : block.level === 1 ? 10 : 6;
        const lines = wrap(block.text, "F2", size, TEXT_W);
        need(before + lines.length * leading + 2 * BODY_LEADING);
        if (!atTop()) y -= before;
        for (const line of lines) {
          ops().push(drawText("F2", size, MARGIN, y - size, line));
          y -= leading;
        }
        y -= 2;
        break;
      }
      case "para":
      case "bullet": {
        const isBullet = block.kind === "bullet";
        const indent = isBullet
          ? block.level * BULLET_INDENT + BULLET_INDENT
          : block.indent * INDENT;
        const textX = MARGIN + indent + (isBullet ? BULLET_TEXT : 0);
        const lines = wrap(block.text, "F1", BODY, MARGIN + TEXT_W - textX);
        lines.forEach((line, i) => {
          need(BODY_LEADING);
          if (i === 0 && isBullet) {
            // Code 149 (octal 225) is the bullet in WinAnsiEncoding.
            ops().push(
              `BT /F1 ${BODY} Tf ${num(MARGIN + indent - BULLET_INDENT + 2)} ${num(y - BODY)} Td (\\225) Tj ET`,
            );
          }
          ops().push(drawText("F1", BODY, textX, y - BODY, line));
          y -= BODY_LEADING;
        });
        y -= PARA_GAP;
        break;
      }
      case "row": {
        const font: FontName = block.bold ? "F2" : "F1";
        const fractions = COLUMN_WIDTHS[block.cells.length - 2] as number[];
        const widths = fractions.map((f) => TEXT_W * f);
        const wrapped = block.cells.map((cell, c) =>
          wrap(cell, font, BODY, (widths[c] as number) - 2 * CELL_PAD),
        );
        const height =
          Math.max(...wrapped.map((lines) => lines.length)) * BODY_LEADING +
          2 * CELL_PAD;
        // Keep a header row with the row that follows it.
        need(block.bold ? height + 2 * BODY_LEADING : height);
        let left = MARGIN;
        wrapped.forEach((lines, c) => {
          const colWidth = widths[c] as number;
          lines.forEach((line, i) => {
            // Money amounts line up on the right edge of their column.
            const right = c > 0 && block.cells.length > 2 && MONEY.test(line);
            const x = right
              ? left + colWidth - CELL_PAD - textWidth(font, BODY, line)
              : left + CELL_PAD;
            ops().push(
              drawText(
                font,
                BODY,
                x,
                y - CELL_PAD - BODY - i * BODY_LEADING,
                line,
              ),
            );
          });
          left += colWidth;
        });
        y -= height;
        ops().push(drawRule(MARGIN, MARGIN + TEXT_W, y, 0.75, 0.4));
        break;
      }
    }
  }
  return pages;
}

// ---------------------------------------------------------------------------
// Page furniture: watermark, header, footer

function furniture(
  pageNumber: number,
  pageCount: number,
): { behind: string; front: string } {
  const size = 130;
  const word = "SAMPLE";
  const width = textWidth("F2", size, word);
  const capHeight = 0.718 * size;
  const c = Math.SQRT1_2;
  const dx = -width / 2;
  const dy = -capHeight / 2;
  const e = PAGE_W / 2 + c * (dx - dy);
  const f = PAGE_H / 2 + c * (dx + dy);
  const behind = [
    "q /GS1 gs 0.5 g",
    `BT /F2 ${size} Tf ${num(c)} ${num(c)} ${num(-c)} ${num(c)} ${num(e)} ${num(f)} Tm (${word}) Tj ET`,
    "Q",
  ].join("\n");

  const footerText = `SAMPLE, page ${pageNumber} of ${pageCount}`;
  const headerW = textWidth("F2", 8, HEADER_TEXT);
  const footerW = textWidth("F1", 8, footerText);
  const front = [
    "q 0.3 g",
    drawText("F2", 8, (PAGE_W - headerW) / 2, PAGE_H - 44, HEADER_TEXT),
    drawText("F1", 8, (PAGE_W - footerW) / 2, 40, footerText),
    "Q",
    drawRule(MARGIN, MARGIN + TEXT_W, PAGE_H - 50, 0.6, 0.4),
    drawRule(MARGIN, MARGIN + TEXT_W, 54, 0.6, 0.4),
  ].join("\n");
  return { behind, front };
}

// ---------------------------------------------------------------------------
// PDF writer

function latin1(text: string): Buffer {
  return Buffer.from(text, "latin1");
}

function buildPdf(title: string, pages: string[][]): Buffer {
  const count = pages.length;
  // Object numbers: 1 catalog, 2 page tree, 3 and 4 fonts, 5 ExtGState, 6 info,
  // then a page object and a content stream for each page.
  const firstPage = 7;
  const bodies: string[] = [];
  const kids = pages.map((_, i) => `${firstPage + 2 * i} 0 R`).join(" ");
  bodies[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  bodies[2] = `<< /Type /Pages /Kids [${kids}] /Count ${count} >>`;
  bodies[3] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  bodies[4] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  bodies[5] = "<< /Type /ExtGState /ca 0.22 /CA 0.22 >>";
  bodies[6] = `<< /Title (${escapeText(title)}) /Subject (SAMPLE: invented document for testing) >>`;

  const streams = new Map<number, string>();
  pages.forEach((ops, i) => {
    const pageObj = firstPage + 2 * i;
    const contentObj = pageObj + 1;
    const { behind, front } = furniture(i + 1, count);
    streams.set(contentObj, [behind, ...ops, front].join("\n"));
    bodies[pageObj] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /ExtGState << /GS1 5 0 R >> >> " +
      `/Contents ${contentObj} 0 R >>`;
  });

  const chunks: Buffer[] = [
    Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1"),
  ];
  let offset = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  const total = firstPage + 2 * count - 1;
  for (let n = 1; n <= total; n++) {
    const body = bodies[n];
    if (body === undefined && !streams.has(n))
      throw new Error(`Missing PDF object ${n}`);
    const stream = streams.get(n);
    let text: string;
    if (stream !== undefined) {
      text = `${n} 0 obj\n<< /Length ${latin1(stream).length} >>\nstream\n${stream}\nendstream\nendobj\n`;
    } else {
      text = `${n} 0 obj\n${body}\nendobj\n`;
    }
    const buf = latin1(text);
    offsets[n] = offset;
    chunks.push(buf);
    offset += buf.length;
  }

  let xref = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= total; n++) {
    xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  chunks.push(latin1(xref));
  return Buffer.concat(chunks);
}

// ---------------------------------------------------------------------------
// Main

type Entry = { id: string; file: string; title: string; about: string };

function main() {
  const dir = fileURLToPath(new URL("../library-sample/", import.meta.url));
  const index = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as Entry[];
  for (const entry of index) {
    if (entry.file !== `${entry.id}.pdf`)
      throw new Error(`${entry.id}: file must be ${entry.id}.pdf`);
    const where = `source/${entry.id}.txt`;
    const source = readFileSync(`${dir}${where}`, "utf8");
    const blocks = parse(source, where);
    const pages = layout(blocks);
    const title = (blocks[0] as { text: string }).text;
    const pdf = buildPdf(title, pages);
    writeFileSync(`${dir}${entry.file}`, pdf);
    console.log(
      `${entry.file}: ${pages.length} page${pages.length === 1 ? "" : "s"}, ${pdf.length} bytes`,
    );
  }
}

main();

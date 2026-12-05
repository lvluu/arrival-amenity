import { fields } from "./fields";
import { EMP_CODE, mainLine, type Row, type Villa } from "./parse";
import { box, type Line, type PageImage, type TextItem } from "./pdf";

const RED = "#d10000";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function label(v: Villa): string {
  return `${v.room}: ${v.roomType} = ${plural(v.bedrooms, "bedroom")}, ${plural(v.guests, "guest")}`;
}

// The items that can hold the company code after the name: "C- FHR" reads as one item, or "C-", "-", "FHR".
const CTS = /^[CTS]-(?:\s|$)/;
// The part of an item that is the code: "C- FHR" -> "FHR", "C- Preferred Partner" -> "Preferred Partner";
// "-FHR 02/12/26" -> "FHR" (the report read the row into one item).
const ARRIVAL = /\s+\d\d\/\d\d\/\d\d.*$/;
const codePart = (item: TextItem) =>
  item.str
    .trim()
    .replace(/^(?:[CTS]-|-)\s*/, "")
    .replace(ARRIVAL, "")
    .trim();
const EMP = /^(?:EMP[A-Z0-9]*\d[A-Z0-9]*|[A-Z]{3,5}\s+EMP[A-Z0-9]*\d[A-Z0-9]*)$/; // the code (EMPECE26), or "EMP EMPECE26"

// The villa's main booking row: its line, and the lines under it up to the next guest row (an EMP code can sit there).
export const blockLines = (lines: Line[], at: number): Line[] => {
  const guestRow = /^\d{3,5}\s+.+?\s+\d\d\/\d\d\/\d\d\s/;
  const end = lines.findIndex((l, i) => i > at && guestRow.test(l.text.trim()));
  return lines.slice(at + 1, end < 0 ? lines.length : end);
};

// The report items the STATUS came from, so the PDF can box them red: the "C- FHR" / "C- Preferred Partner" item when
// the company code gives the status (FHR, PP), the EMP code otherwise (EMP). Nothing when the villa has no status.
// `company` is the report's company code for this row (Row.cts: "FHR", "Preferred Partner", ""); a "C- Preferred Partner"
// can read as several items and is boxed as a whole.
export function statusItems(villa: Villa, line: Line, under: Line[] = [], company = ""): TextItem[] {
  if (!villa.status) return [];
  const items = line.items;
  if (villa.status === "EMP") {
    const emps = [line, ...under].flatMap((l) => l.items.filter((i) => EMP.test(i.str.trim())));
    return emps.length ? emps : items.filter((i) => EMP_CODE.test(i.str)); // "10 EMPECE26" read as one item
  }
  const at = items.findIndex((i) => CTS.test(i.str.trim()));
  if (at < 0) return [];
  // "C-" then "FHR", or "-", "Preferred Partner": the code spills into the items after "C-".
  const parts: TextItem[] = [];
  for (let n = 0, code = ""; ; n++) {
    const item = items[at + n];
    if (!item) return [];
    parts.push(item);
    code = `${code} ${codePart(item)}`.trim();
    if (code === company) return parts;
    if (code && !code.startsWith(company)) return []; // the whole code is there but not ours
  }
}

// The boxed STATUS items as one text, as the evidence panel quotes it: "C- FHR", "C- Preferred Partner", "EMPECE26".
const SPLIT_CODE = /^([CTS])-\s+-\s/; // "C- - Preferred Partner" reads as one company code "C- Preferred Partner"
export function statusText(items: TextItem[]): string {
  return items
    .map((i) => i.str.trim())
    .join(" ")
    .replace(SPLIT_CODE, "$1- ");
}

// Copy of a clean page: every counted row boxed red; on the main row the room type is boxed thick and labelled, and the
// code the STATUS came from ("C- FHR", "EMPECE26") is boxed red too.
export function markPage(
  src: PageImage,
  page: number,
  villas: Villa[],
  lines: Line[],
  notes: number[] = [],
  rows: Row[] = [],
): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement("canvas"), {
    width: src.canvas.width,
    height: src.canvas.height,
  });
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d context unavailable");
  ctx.drawImage(src.canvas, 0, 0);
  const s = src.viewport.scale;
  ctx.strokeStyle = RED;
  for (const v of villas) {
    for (const l of v.lines.filter((l) => lines[l].page === page)) {
      ctx.lineWidth = 1.4 * s;
      ctx.strokeRect(...box(src.viewport, lines[l].items));
      const f = fields(lines[l], v.roomType);
      ctx.lineWidth = 2.6 * s;
      if (f.guests.length) ctx.strokeRect(...box(src.viewport, f.guests)); // adults + children: every row adds up
      if (l !== mainLine(v)) continue;
      const company = rows.find((r) => r.line === l)?.cts ?? "";
      const status = statusItems(v, lines[l], blockLines(lines, l), company);
      for (const item of status.filter((i) => lines[l].items.includes(i))) {
        ctx.strokeRect(...box(src.viewport, [item], 2)); // the company or EMP code the STATUS came from
      }
      if (!f.type.length) continue;
      const [x, y, w, h] = box(src.viewport, f.type); // room type: bedrooms, from the main booking row
      ctx.strokeRect(x, y, w, h);
      const text = label(v);
      ctx.font = `600 ${11 * s}px system-ui, sans-serif`;
      ctx.fillStyle = "#fff";
      ctx.fillRect(x - 2, y - 15 * s, ctx.measureText(text).width + 6, 13 * s);
      ctx.fillStyle = RED;
      ctx.fillText(text, x + 1, y - 5 * s);
    }
  }
  for (const n of notes.filter((n) => lines[n].page === page)) {
    ctx.lineWidth = 2.6 * s;
    const { cx, cy, rx, ry } = ring(src, lines[n]);
    ctx.beginPath(); // a circle (ellipse) round the "consecutive bookings" comment
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvas;
}

// The comment text itself, not the "Res. Comments / Reservation" labels left of it.
const commentItems = (line: Line) => {
  const hit = line.items.filter((i) => /consecutive|party|\(\d/i.test(i.str));
  return hit.length ? hit : line.items;
};

// Ellipse round the comment text, in canvas pixels.
function ring(src: PageImage, line: Line) {
  const s = src.viewport.scale;
  const [x, y, w, h] = box(src.viewport, commentItems(line), 0);
  return { cx: x + w / 2, cy: y + h / 2, rx: (w / 2) * 1.12 + 12 * s, ry: h * 0.5 * 1.5 + 8 * s };
}

// Proof strip for a "consecutive bookings" comment: its line, cut from the marked page with the red circle.
export function cropComment(marked: HTMLCanvasElement, src: PageImage, line: Line): HTMLCanvasElement {
  const s = src.viewport.scale;
  const { cx, cy, rx, ry } = ring(src, line);
  const pad = 4 * s;
  const [x, y, w, h] = [cx - rx - pad, cy - ry - pad, 2 * (rx + pad), 2 * (ry + pad)];
  const out = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("canvas 2d context unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(marked, x, y, w, h, 0, 0, w, h);
  return out;
}

// Proof strip for one guest row, sized for a phone: "room + name + C- FHR" above "dates .. type .. adults, children".
// Cut from the marked page, so the red boxes come along.
export function cropRow(marked: HTMLCanvasElement, src: PageImage, line: Line, roomType: string): HTMLCanvasElement {
  const s = src.viewport.scale;
  const dateAt = line.items.findIndex((i) => /\d\d\/\d\d\/\d\d/.test(i.str));
  const head = line.items.slice(0, dateAt < 0 ? 2 : dateAt); // the company code ("C- FHR") stays: its red box is the STATUS proof
  const types = fields(line, roomType).type;
  const tail = dateAt < 0 ? [] : line.items.slice(dateAt);
  const row = box(src.viewport, line.items);
  const top = row[1] - 2 * s;
  const height = row[3] + 4 * s;
  const slices: [x: number, w: number][] = [];
  const [hx] = box(src.viewport, head.length ? head : line.items.slice(0, 1), 6 * s);
  slices.push([hx, Math.max(row[0] + row[2] + 4 * s - hx, 40 * s)]); // through the row's end: the C/T/S item sits there
  if (tail.length && types.length) {
    const [tx] = box(src.viewport, tail, 6 * s);
    const [kx, , kw] = box(src.viewport, types);
    slices.push([tx, kx + kw + 80 * s - tx]); // through adults, children, rooms
  }
  const width = Math.max(...slices.map(([, w]) => w));
  const out = Object.assign(document.createElement("canvas"), { width, height: height * slices.length });
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("canvas 2d context unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  for (const [i, [x, w]] of slices.entries()) ctx.drawImage(marked, x, top, w, height, 0, i * height, w, height);
  return out;
}

// iOS Safari caps total canvas memory; zero the size to give it back right away.
export function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

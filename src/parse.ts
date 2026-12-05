import { guessBedrooms, type Settings } from "./settings";

// Parses the Opera "Enhanced Pre Arrival Report" text lines into villas with bedrooms and guests.
// A guest row: room, name [C/T/S], arrival, departure, nights, room type, adults, children, rooms, ...
// The C/T/S part reads "C- Jersey David" (title and name) or "C- Preferred Partner" / "C- FHR" (no title).
const ROW =
  /^(\d{3,5})\s+(.+?)\s+(\d\d\/\d\d\/\d\d)\s+(\d\d\/\d\d\/\d\d)\s+(\d+)\s+([A-Z][A-Z0-9]*)\s+(\d+)\s+(\d+)\s+(\d+)\b/;

export interface Row {
  line: number;
  room: string;
  name: string;
  cts: string; // company / title code between the name and the arrival date ("C- FHR", "C- Preferred Partner", "")
  arrival: string;
  departure: string;
  nights: number;
  roomType: string;
  adults: number;
  children: number;
}

export interface Villa {
  room: string;
  roomType: string;
  arrival: string;
  nights: number;
  lines: number[];
  names: string[];
  rowGuests: number[]; // adults + children per report row, in report order
  adults: number;
  children: number;
  guests: number;
  bedrooms: number;
  checkType: boolean; // room type was added automatically and nobody has checked its bedrooms yet
  status: string; // STATUS: FHR, PP, EMP, or "" when the report names no code
}

export interface Summary {
  villas: Villa[]; // guests > 0: counted
  skipped: Villa[]; // guests = 0 on every row (sharer-only or standby): not counted
  totals: { villas: number; bedrooms: number; guests: number; adults: number; children: number };
}

export function parseRows(lines: string[]): Row[] {
  return lines.flatMap((line, index) => {
    const m = line.trim().match(ROW);
    if (!m) return [];
    const [, room, nameCts, arrival, departure, nights, roomType, adults, children] = m;
    // "C/T/S" is the company or title between the name and the arrival date ("C- FHR", "C- Preferred Partner").
    const [name, cts] = nameCts.split(/\s[CTS]-\s/);
    return [
      {
        line: index,
        room,
        name: name.replace(/^\*/, "").trim(),
        cts: (cts ?? "").trim(),
        arrival,
        departure,
        nights: Number(nights),
        roomType,
        adults: Number(adults),
        children: Number(children),
      },
    ];
  });
}

// The report lines after a guest row, up to the next guest row: conf. no., ETA, transfer, specials, traces, and codes
// like an EMP employee code that belong to that booking.
export function block(texts: string[], line: number): string[] {
  const end = texts.findIndex((t, i) => i > line && ROW.test(t.trim()));
  return texts.slice(line + 1, end < 0 ? texts.length : end);
}

// "25/10/26" (report format, dd/mm/yy) -> Date, or null.
export function reportDate(s: string | undefined): Date | null {
  const m = s?.match(/^(\d\d)\/(\d\d)\/(\d\d)$/);
  return m ? new Date(2000 + Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
}

// Arrival dates in report order. A report can cover several days ("Arrival Date" sections); each day is its own
// list of beds and guests.
export function arrivalDates(rows: Row[]): string[] {
  return [...new Set(rows.map((r) => r.arrival))];
}

// One villa per arrival date and room number: every row of that room on that day is summed. Rows with 0 guests are sharers and add nothing;
// a villa whose rows all have 0 guests is not counted. `texts` are the report's line texts: the STATUS can also sit on a
// line under the booking (an EMP code).
export function summarize(rows: Row[], settings: Settings, texts: string[] = []): Summary {
  const byRoom = new Map<string, Row[]>(); // keyed by date too: a villa can leave and get new guests the same report
  for (const r of rows) {
    const key = `${r.arrival} ${r.room}`;
    byRoom.set(key, [...(byRoom.get(key) ?? []), r]);
  }
  const all: Villa[] = [...byRoom.values()].map((rs) => {
    const main = rs.find((r) => r.adults + r.children > 0) ?? rs[0];
    const adults = rs.reduce((s, r) => s + r.adults, 0);
    const children = rs.reduce((s, r) => s + r.children, 0);
    return {
      room: main.room,
      roomType: main.roomType,
      arrival: main.arrival,
      nights: main.nights,
      lines: rs.map((r) => r.line),
      names: rs.map((r) => r.name),
      rowGuests: rs.map((r) => r.adults + r.children),
      adults,
      children,
      guests: adults + children,
      bedrooms: settings.roomTypes[main.roomType] ?? guessBedrooms(main.roomType),
      checkType: !(main.roomType in settings.roomTypes) || settings.unconfirmed.includes(main.roomType),
      status: status(main.cts, texts.length ? block(texts, main.line) : []),
    };
  });
  const villas = all.filter((v) => v.guests > 0);
  const sum = (f: (v: Villa) => number) => villas.reduce((s, v) => s + f(v), 0);
  return {
    villas,
    skipped: all.filter((v) => v.guests === 0),
    totals: {
      villas: villas.length,
      bedrooms: sum((v) => v.bedrooms),
      guests: sum((v) => v.guests),
      adults: sum((v) => v.adults),
      children: sum((v) => v.children),
    },
  };
}

// The booking row with guests (the others are sharers): its name, room type and ETA stand for the villa.
export const mainLine = (v: Villa): number =>
  v.lines[
    Math.max(
      0,
      v.rowGuests.findIndex((g) => g > 0),
    )
  ];

// STATUS from the report's company code: "Preferred Partner" -> PP, "FHR" -> FHR, "Abercrombie & Kent" -> "".
// Failing that, an employee code on the booking (EMPECE26, EMPCMP26, ...) -> EMP.
export const EMP_CODE = /\bEMP[A-Z0-9]+\b/;

export function status(cts: string, texts: string[]): string {
  const company = cts.trim();
  if (/^preferred partner$/i.test(company)) return "PP";
  if (/^[A-Z0-9]{2,6}$/.test(company)) return company;
  return texts.some((t) => EMP_CODE.test(t)) ? "EMP" : "";
}

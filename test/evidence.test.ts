import { expect, test } from "bun:test";
import { statusItems, statusText } from "../src/evidence";
import type { Villa } from "../src/parse";
import type { Line, TextItem } from "../src/pdf";

const line = (...strs: string[]): Line => ({
  text: strs.join(" "),
  page: 1,
  items: strs.map(
    (str, i) => ({ str, transform: [7, 0, 0, 7, i * 30, 100], width: 20, height: 7 }) as unknown as TextItem,
  ),
});
const villa = (status: string) => ({ status }) as Villa;
// What markPage boxes, and the text the evidence panel quotes from it.
const boxed = (v: Villa, l: Line, under: Line[] = [], company = "") => statusText(statusItems(v, l, under, company));

test("FHR: boxes the 'C- FHR' company item on the booking row", () => {
  const l = line("1020", "Doe,Ed,Mr.", "C- FHR", "02/12/26", "05/12/26", "3", "RD2", "2", "0");
  expect(boxed(villa("FHR"), l, [], "FHR")).toBe("C- FHR");
});

test("PP: boxes the 'C- Preferred Partner' company, not the name", () => {
  const l = line("5260", "*Roe,Ann,Mrs.", "C- Preferred Partner", "02/12/26", "05/12/26", "3", "RD2", "2", "0");
  expect(boxed(villa("PP"), l, [], "Preferred Partner")).toBe("C- Preferred Partner");
});

test("the report reads 'C-' and the code as separate items: both are boxed", () => {
  const l = line("1020", "Doe,Ed,Mr.", "C-", "FHR", "02/12/26", "05/12/26", "3", "RD2", "2", "0");
  expect(boxed(villa("FHR"), l, [], "FHR")).toBe("C- FHR");
});

test("the real report reads 'C-', '-', 'Preferred Partner': all three are boxed", () => {
  const l = line("5260", "*Roe,Ann,Mrs.", "C-", "-", "Preferred Partner", "02/12/26", "05/12/26", "3", "RD2", "2");
  expect(boxed(villa("PP"), l, [], "Preferred Partner")).toBe("C- Preferred Partner");
});

test("EMP: boxes the EMPECE26 on the continuation line under the booking row", () => {
  const l = line("4210", "*Moe,Kate,Ms.", "02/12/26", "06/12/26", "4", "VK", "2", "0");
  const under = line("2969383", "10", "EMPECE26", "12:10", "own", "transfer");
  expect(boxed(villa("EMP"), l, [under])).toBe("EMPECE26");
});

test("EMP written as 'EMP EMPECE26' on the booking row: the item holding the code is boxed", () => {
  const l = line("4210", "*Moe,Kate,Ms.", "02/12/26", "06/12/26", "4", "VK", "2", "1", "SPE", "WEB", "EMP EMPECE26");
  expect(boxed(villa("EMP"), l)).toBe("EMP EMPECE26");
});

test("no status: nothing boxed, so a long company name is not circled", () => {
  const l = line("6070", "*Lee,Adele,Ms.", "C- Abercrombie & Kent", "02/12/26", "08/12/26", "3", "RD2", "3", "0");
  expect(statusItems(villa(""), l, [], "Abercrombie & Kent")).toEqual([]);
});

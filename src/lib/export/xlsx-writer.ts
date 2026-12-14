/**
 * Turns the Listing Export cell matrix into `listing.xlsx` bytes with
 * `write-excel-file`. The single-thread build needs no Web Worker and runs the
 * same in the browser and in Node tests.
 */
import writeXlsxFile, { type Row } from "write-excel-file/universal-single-thread";
import type { SheetCell } from "./listing-export";

function toCell(cell: SheetCell, header: boolean) {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "string") {
    return header ? { value: cell, type: String, fontWeight: "bold" as const } : { value: cell, type: String };
  }
  // SpreadsheetML stores the formula without its leading "=".
  return { value: cell.formula.replace(/^=/, ""), type: "Formula" as const };
}

export async function writeListingXlsx(matrix: SheetCell[][]): Promise<Uint8Array> {
  const rows = matrix.map((cells, r) => cells.map((cell) => toCell(cell, r === 0))) as Row[];
  const buffer = await writeXlsxFile(rows, { sheet: "Listings", stickyRowsCount: 1 }).toArrayBuffer();
  return new Uint8Array(buffer);
}

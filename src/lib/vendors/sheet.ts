import ExcelJS from "exceljs";

// Reads the first worksheet of an Excel workbook, or a CSV file, into rows of text.
// Empty rows are dropped and every row is cut or padded to the header's width.

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return v.result === undefined || v.result === null ? "" : cellText(v.result as ExcelJS.CellValue);
    if ("error" in v) return "";
  }
  return typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v);
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  // Excel in some locales saves with semicolons.
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export async function readSheet(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  let rows: string[][];
  if (name.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets[0];
    if (!ws) return [];
    rows = [];
    ws.eachRow({ includeEmpty: false }, (r) => {
      const values = r.values as ExcelJS.CellValue[];
      rows.push(values.slice(1).map(cellText));
    });
  } else if (name.endsWith(".csv") || name.endsWith(".txt")) {
    rows = parseCsv(await file.text());
  } else {
    throw new Error("Upload an Excel sheet (.xlsx) or a CSV file.");
  }
  rows = rows.filter((r) => r.join("").trim() !== "");
  const width = rows[0]?.length ?? 0;
  return rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
}

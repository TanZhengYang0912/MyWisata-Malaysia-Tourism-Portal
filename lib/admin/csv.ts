import { neutralizeCsvFormula } from "@/lib/export-csv";

export function csvCell(value: unknown): string {
  const text = neutralizeCsvFormula(String(value ?? ""));
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}

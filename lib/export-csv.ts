/**
 * Utility to format and trigger a client-side CSV file download in the browser.
 * Adds a UTF-8 BOM so Microsoft Excel and other spreadsheet tools correctly render international characters.
 */

export interface CsvColumn<T> {
  header: string;
  accessor: (item: T) => string | number | boolean | null | undefined;
}

/**
 * Customers choose their own names, so a cell that starts like a formula would run when staff open
 * the file in Excel. A leading apostrophe keeps it as text; real numbers such as -5.00 are untouched.
 */
export function neutralizeCsvFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) && !/^[+-]?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
}

export function formatCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '""';
  }
  const str = neutralizeCsvFormula(String(value));
  // Escape double quotes by doubling them
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function generateCsvContent<T>(columns: CsvColumn<T>[], items: T[]): string {
  const headerRow = columns.map((col) => formatCsvCell(col.header)).join(',');
  const dataRows = items.map((item) =>
    columns.map((col) => formatCsvCell(col.accessor(item))).join(',')
  );

  return '\uFEFF' + [headerRow, ...dataRows].join('\r\n');
}

export function downloadCsvFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportToCsv<T>(filename: string, columns: CsvColumn<T>[], items: T[]): void {
  const csvContent = generateCsvContent(columns, items);
  downloadCsvFile(filename, csvContent);
}

// Stops a runaway loop; at 24-50 rows a page this is far above one vendor's list.
const MAX_EXPORT_PAGES = 400;

/** Reads every page of a paginated vendor list, so an export matches the list total and not one screen. */
export async function fetchAllPages<T extends { id: string }>(endpoint: string, filters: URLSearchParams): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let page = 1, totalPages = 1; page <= totalPages; page += 1) {
    const params = new URLSearchParams(filters);
    params.set('page', String(page));
    params.set('pageSize', '50');
    const response = await fetch(`${endpoint}?${params}`, { cache: 'no-store' });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(payload?.data?.items)) throw new Error(payload?.error?.message || 'export_failed');
    totalPages = Number(payload.data.pagination?.totalPages) || 1;
    if (totalPages > MAX_EXPORT_PAGES) throw new Error('export_too_large');
    // A sale during the export can shift rows onto the next page, so keep each id once.
    for (const row of payload.data.items as T[]) rows.set(row.id, row);
  }
  return [...rows.values()];
}

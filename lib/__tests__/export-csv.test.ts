import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchAllPages, formatCsvCell, generateCsvContent, type CsvColumn } from '../export-csv';

describe('export-csv', () => {
  describe('formatCsvCell', () => {
    it('wraps string in quotes and handles null/undefined', () => {
      expect(formatCsvCell('hello')).toBe('"hello"');
      expect(formatCsvCell(null)).toBe('""');
      expect(formatCsvCell(undefined)).toBe('""');
      expect(formatCsvCell(123)).toBe('"123"');
    });

    it('escapes internal double quotes by doubling them', () => {
      expect(formatCsvCell('John "The Boss" Doe')).toBe('"John ""The Boss"" Doe"');
    });
  });

  it('keeps a customer-chosen name from running as a spreadsheet formula', () => {
    expect(formatCsvCell('=HYPERLINK("https://evil.example")')).toBe(`"'=HYPERLINK(""https://evil.example"")"`);
    expect(formatCsvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(formatCsvCell('-5.00')).toBe('"-5.00"');
  });

  describe('fetchAllPages', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('reads every page once with the current filters', async () => {
      const pages = [[{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]];
      const fetchMock = vi.fn(async (url: string) => {
        const page = Number(new URL(url, 'http://x').searchParams.get('page'));
        return Response.json({ data: { items: pages[page - 1], pagination: { totalPages: 2 } } });
      });
      vi.stubGlobal('fetch', fetchMock);
      expect(await fetchAllPages('/api/list', new URLSearchParams({ q: 'x' }))).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1][0])).toContain('q=x');
    });

    it('fails instead of saving a partial file', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { message: 'no' } }, { status: 500 })));
      await expect(fetchAllPages('/api/list', new URLSearchParams())).rejects.toThrow('no');
    });
  });

  describe('generateCsvContent', () => {
    interface SampleData {
      id: string;
      name: string;
      amount: number;
    }

    const columns: CsvColumn<SampleData>[] = [
      { header: 'ID', accessor: (d) => d.id },
      { header: 'Name', accessor: (d) => d.name },
      { header: 'Amount (RM)', accessor: (d) => d.amount },
    ];

    it('generates properly formatted CSV with UTF-8 BOM', () => {
      const data: SampleData[] = [
        { id: '1', name: 'Penang Tour', amount: 50 },
        { id: '2', name: 'Melaka Cruise', amount: 35.5 },
      ];

      const csv = generateCsvContent(columns, data);

      expect(csv.startsWith('\uFEFF')).toBe(true);
      const rows = csv.replace('\uFEFF', '').split('\r\n');
      expect(rows[0]).toBe('"ID","Name","Amount (RM)"');
      expect(rows[1]).toBe('"1","Penang Tour","50"');
      expect(rows[2]).toBe('"2","Melaka Cruise","35.5"');
    });
  });
});

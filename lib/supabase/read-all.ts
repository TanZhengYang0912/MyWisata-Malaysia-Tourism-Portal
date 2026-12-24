/** PostgREST never returns more than this many rows per request, whatever `.limit()` asks for. */
export const READ_PAGE_SIZE = 1000;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Reads every row of a query that totals or counts are computed from.
 * `page` must build a fresh query each call, with a unique final sort key, and
 * apply `.range(from, to)`; otherwise rows can repeat or go missing.
 */
export async function readAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<PageResult<T>> {
  const rows: T[] = [];
  for (let from = 0; ; from += READ_PAGE_SIZE) {
    const { data, error } = await page(from, from + READ_PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < READ_PAGE_SIZE) return { data: rows, error: null };
  }
}

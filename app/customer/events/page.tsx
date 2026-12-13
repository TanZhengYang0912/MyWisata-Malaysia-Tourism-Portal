import { redirect } from "next/navigation";
import { appendCustomerQuery } from "@/lib/customer/navigation-context";

/** A real YYYY-MM-DD calendar date, or null (bad values fall back to all events). */
function parseDateParam(value: string | string[] | undefined): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

/** Events now live in Explore's List; a shared ?date= link keeps its day as a one-day range. */
export default async function CustomerEventsPage({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const date = parseDateParam((await searchParams).date);
  redirect(appendCustomerQuery("/customer/explore", { tab: "experiences", ...(date ? { from: date, to: date } : {}) }));
}

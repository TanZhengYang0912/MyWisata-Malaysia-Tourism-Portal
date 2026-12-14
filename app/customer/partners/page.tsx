import { redirect } from "next/navigation";
import { appendCustomerQuery } from "@/lib/customer/navigation-context";

/** Vendors are searched in Explore's List now; keep only the search and state from an old link. */
export default async function PartnersPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { q, state } = (await searchParams) ?? {};
  redirect(appendCustomerQuery("/customer/explore", { tab: "experiences", q, state }));
}

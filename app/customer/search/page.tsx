import { redirect } from "next/navigation";
import { appendCustomerQuery } from "@/lib/customer/navigation-context";
export default async function SearchRedirectPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { q, state } = (await searchParams) ?? {};
  redirect(appendCustomerQuery("/customer/explore", { tab: "experiences", q, state }));
}

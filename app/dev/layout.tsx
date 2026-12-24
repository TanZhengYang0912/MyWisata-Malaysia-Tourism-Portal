import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { isDemoToolRuntimeEnabled } from "@/lib/demo/runtime";

/** Every page under /dev is a prototype or demo tool and must not exist in production. */
export default function DevLayout({ children }: { children: ReactNode }) {
  if (!isDemoToolRuntimeEnabled()) notFound();
  return children;
}

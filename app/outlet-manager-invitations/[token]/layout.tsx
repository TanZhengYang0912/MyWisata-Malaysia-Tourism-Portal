import type { Metadata } from "next";

export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function OutletManagerInvitationLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}

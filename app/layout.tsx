import { Suspense } from "react";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { Fraunces, Plus_Jakarta_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/components/providers/auth";
import { CartProvider } from "@/components/providers/cart";
import { ActionFeedbackProvider } from "@/components/providers/action-feedback";
import { AppDialogProvider } from "@/components/providers/app-dialog";
import { ThemeProvider } from "@/components/providers/theme";
import { FontSizeProvider, FontSizeScript } from "@/components/providers/font-size";
import { AppI18nProvider, type AppI18nResources } from "@/components/providers/i18n-provider";
import { ReferenceCurrencyProvider } from "@/components/providers/reference-currency";
import { getReferenceRate } from "@/lib/currency/rates";
import {
  LEGACY_REFERENCE_CURRENCY_COOKIE,
  REFERENCE_CURRENCY_COOKIE,
  resolveReferenceCurrencyPreference,
} from "@/lib/currency/reference";
import { getRequestLocale } from "@/lib/i18n/server";
import { loadLocaleResources, selectPageResources } from "@/lib/i18n/resources";
import { RouteScrollReset } from "@/components/shared/route-scroll-reset";

// opsz lets large display titles use Fraunces's display cut instead of the 14 px text cut (narrower, as in the approved Home sample).
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], display: "swap", axes: ["opsz"] });
const plusJakartaSans = Plus_Jakarta_Sans({ variable: "--font-plus-jakarta-sans", subsets: ["latin"], display: "swap" });
const ibmPlexMono = IBM_Plex_Mono({ variable: "--font-ibm-plex-mono", subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  applicationName: "MYLawatan",
  title: "MYLawatan — Malaysia Tourism Portal",
  description: "Discover, book and share authentic Malaysian tourism experiences.",
  icons: {
    icon: [{ url: "/icon.png?v=2", type: "image/png" }],
    shortcut: ["/icon.png?v=2"],
    apple: ["/icon.png?v=2"],
  },
  openGraph: {
    title: "MYLawatan — Malaysia Tourism Portal",
    description: "Discover, book and share authentic Malaysian tourism experiences.",
    siteName: "MYLawatan",
    type: "website",
  },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getRequestLocale();
  const cookieStore = await cookies();
  const currency = resolveReferenceCurrencyPreference(
    cookieStore.get(REFERENCE_CURRENCY_COOKIE)?.value,
    cookieStore.get(LEGACY_REFERENCE_CURRENCY_COOKIE)?.value,
  );
  const referenceRate = await getReferenceRate(currency);
  const resources = await loadLocaleResources(locale);
  // Browse pages inline only the copy they render; see selectPageResources.
  const page = selectPageResources(resources, (await headers()).get("x-app-pathname") ?? "");
  const resourcesByLocale: AppI18nResources = {
    [locale]: page.resources,
  };

  return (
    <html
      lang={locale}
      translate="no"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${fraunces.variable} ${plusJakartaSans.variable} ${ibmPlexMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <FontSizeScript />
        <ThemeProvider>
          <FontSizeProvider>
            <AppI18nProvider locale={locale} resources={resourcesByLocale} partialNamespaces={page.partialNamespaces}>
              <AppDialogProvider>
                <ReferenceCurrencyProvider currency={currency} snapshot={referenceRate}>
                <ActionFeedbackProvider>
                  <AuthProvider>
                    <CartProvider>
                      <Suspense fallback={null}>
                        <RouteScrollReset />
                      </Suspense>
                      {children}
                    </CartProvider>
                  </AuthProvider>
                </ActionFeedbackProvider>
                </ReferenceCurrencyProvider>
              </AppDialogProvider>
            </AppI18nProvider>
          </FontSizeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

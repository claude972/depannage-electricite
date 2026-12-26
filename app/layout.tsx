import "leaflet/dist/leaflet.css";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { BRAND_NAME, SITE_TITLE } from "@/lib/brand";
import { NOINDEX, SHARE_IMAGE, SITE_DESCRIPTION, siteIndexable, siteUrl } from "@/lib/site-seo";
import "./globals.css";
import { PwaRegistration } from "@/components/pwa-registration";
import { SkipLink } from "@/components/app/skip-link";
import { ThemeProvider } from "@/components/app/theme-provider";
import { THEME_INIT_SCRIPT } from "@/components/app/theme";
import { BOOT_WAIT_SCRIPT } from "@/components/app/boot-cover";

// Plus Jakarta Sans, self-hosted (OFL 1.1 — see app/fonts/OFL.txt and PROVENANCE.md). Exposed as
// the CSS variable --font-jakarta only: no global font change until a screen opts in (.ui-v2).
const jakarta = localFont({
  src: [
    { path: "./fonts/plus-jakarta-sans-400.ttf", weight: "400", style: "normal" },
    { path: "./fonts/plus-jakarta-sans-500.ttf", weight: "500", style: "normal" },
    { path: "./fonts/plus-jakarta-sans-600.ttf", weight: "600", style: "normal" },
    { path: "./fonts/plus-jakarta-sans-700.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-jakarta",
  display: "swap",
  fallback: ["system-ui", "sans-serif"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: SITE_TITLE, template: `%s — ${BRAND_NAME}` },
  description: SITE_DESCRIPTION,
  robots: siteIndexable() ? { index: true, follow: true } : NOINDEX,
  openGraph: { type: "website", locale: "fr_FR", siteName: BRAND_NAME, images: [SHARE_IMAGE] },
  twitter: { card: "summary_large_image", images: [SHARE_IMAGE] },
  manifest: "/manifest.webmanifest",
  applicationName: BRAND_NAME,
  appleWebApp: { capable: true, statusBarStyle: "default", title: BRAND_NAME },
  icons: {
    icon: [{ url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Neutral per system scheme, aligned with the manifest and THEME_COLOR (components/app/theme.ts).
  // Themed surfaces override every variant with the explicit choice while mounted.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#121417" },
  ],
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning on <html> ONLY: the static script below sets data-ui-theme before
    // hydration, which React would otherwise report as an extra attribute. Children are unaffected.
    <html lang="fr" className={jakarta.variable} suppressHydrationWarning>
      <head>
        {/* Static anti-flash script (no interpolation): only sets data-ui-theme. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Same rule: only sets data-boot-wait (home page hidden while a session or a link loads). */}
        <script dangerouslySetInnerHTML={{ __html: BOOT_WAIT_SCRIPT }} />
      </head>
      <body>
        <SkipLink />
        <PwaRegistration />
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}

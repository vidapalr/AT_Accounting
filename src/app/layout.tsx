import type { Metadata, Viewport } from "next";
import { geistMono, geistSans } from "@/fonts";
import "./globals.css";
import { PRODUCT_DESCRIPTION, PRODUCT_NAME } from "@/lib/product";

/** Neutral defaults; the shop and the staff app set their own titles from the company's brand settings. */
export const metadata: Metadata = {
  title: { default: PRODUCT_NAME, template: "%s" },
  description: PRODUCT_DESCRIPTION,
  applicationName: PRODUCT_NAME,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default" },
};

/** Phone-friendly: fits the screen width, keeps pinch-zoom for people who need larger text. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#142c50",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
